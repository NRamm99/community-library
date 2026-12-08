import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

const maanen = {
  id: 'loan-1',
  bookId: 'book-1',
  title: 'Månen over Møllegade',
  author: 'Sofie Holm',
  coverUrl: 'https://covers.example.test/maanen.jpg',
  loanedAt: '2026-11-04T10:00:00.000Z',
  shelf: { code: 'A03', genre: 'Romaner' },
};
const natten = {
  id: 'loan-2',
  bookId: 'book-2',
  title: 'Natten har øjne',
  author: 'Lea Nørgaard',
  coverUrl: null,
  loanedAt: '2026-10-29T10:00:00.000Z',
  shelf: null,
};

// Answers the loans and the signed-in member. loansAnswer can also be an Error.
function api(loansAnswer = () => Response.json([maanen, natten])) {
  return vi.fn(async (url) => {
    if (url === '/api/me/loans') return loansAnswer();
    if (url === '/api/auth/me') return Response.json({ id: 'member-1', name: 'Maja Lund' });
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openMyLoansPage(fetchApi = api()) {
  const response = await request(app).get('/mine-laan').expect(200);
  page = new JSDOM(response.text, {
    url: 'http://localhost/mine-laan',
    runScripts: 'outside-only',
  });
  const script = page.window.document.querySelector('script[src="/mine-laan.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/mine-laan.js').expect(200);
  const { HTMLDialogElement } = page.window;
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
    this.dispatchEvent(new page.window.Event('close'));
  };
  page.window.fetch = fetchApi;
  page.window.confirm = vi.fn(() => true);
  page.window.eval(text);

  expect(fetchApi).toHaveBeenCalledWith('/api/me/loans');
  return within(page.window.document.body);
}

function longDate(isoDate) {
  return new Date(isoDate).toLocaleDateString('da-DK', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function rowTexts(table) {
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()),
    );
}

// The messages are in the page from the start and only hidden (or inside a hidden box),
// so wait until neither the message nor anything around it is hidden.
async function shownText(screen, text) {
  const message = screen.getByText(text);
  await vi.waitFor(() => expect(message.closest('[hidden]')).toBeNull());
  return message;
}

afterEach(() => page?.window.close());

describe('my loans page', () => {
  it('shows the heading Mine lån and marks Mine lån as the current page', async () => {
    const screen = await openMyLoansPage();

    expect(screen.getByRole('heading', { level: 2, name: 'Mine lån' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Mine lån' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('shows the name of the member and the number of active loans', async () => {
    const screen = await openMyLoansPage();

    expect(await screen.findByText('Maja Lund · 2 aktive lån')).toBeTruthy();
  });

  it('says 1 aktivt lån for a single loan', async () => {
    const screen = await openMyLoansPage(api(() => Response.json([maanen])));

    expect(await screen.findByText('Maja Lund · 1 aktivt lån')).toBeTruthy();
  });

  it.each([
    ['a 401 answer', () => Response.json({ error: 'Authentication required' }, { status: 401 })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])('shows only the number of loans when the name cannot be read after %s', async (_case, me) => {
    const answers = api();
    const fetchApi = vi.fn((url) => (url === '/api/auth/me' ? me() : answers(url)));
    const screen = await openMyLoansPage(fetchApi);

    const summary = await screen.findByText('2 aktive lån');
    expect(summary.hidden).toBe(false);
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('shows the book, loan date and shelf of every loan in a table', async () => {
    const screen = await openMyLoansPage();

    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Bog', 'Lånt den', 'Fast hyldeplads', 'Handlinger']);
    expect(rowTexts(table)).toEqual([
      [
        'Månen over Møllegade Sofie Holm',
        longDate(maanen.loanedAt),
        'Hylde A03 – Romaner',
        'Aflever Meld problem',
      ],
      [
        'Natten har øjne Lea Nørgaard',
        longDate(natten.loanedAt),
        'Ingen hyldeplads registreret',
        'Aflever Meld problem',
      ],
    ]);
  });

  it('links every title to the book page and shows the cover', async () => {
    const screen = await openMyLoansPage();

    const table = within(await screen.findByRole('table'));
    expect(table.getByRole('link', { name: 'Månen over Møllegade' }).getAttribute('href')).toBe(
      '/book.html?id=book-1',
    );
    const covers = page.window.document.querySelectorAll('#my-loans-table .book-cover');
    expect([...covers].map((cover) => cover.querySelector('img')?.getAttribute('src'))).toEqual([
      maanen.coverUrl,
      undefined,
    ]);
  });

  it('says Du har ingen aktive lån when the member has no loans', async () => {
    const screen = await openMyLoansPage(api(() => Response.json([])));

    await shownText(screen, 'Du har ingen aktive lån');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('asks the visitor to log in after a 401 answer', async () => {
    const screen = await openMyLoansPage(
      api(() => Response.json({ error: 'Authentication required' }, { status: 401 })),
    );

    await shownText(screen, /du skal være logget ind/i);
    expect(screen.getByRole('link', { name: 'Log ind' }).getAttribute('href')).toBe('/login');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it.each([
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['an answer that is not a list', () => Response.json({ loans: [] })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])('shows an error and no table after %s', async (_case, answer) => {
    const screen = await openMyLoansPage(api(answer));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente dine lån/i);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows titles and authors as text, not as HTML', async () => {
    const title = '<img src=x onerror="window.hacked = true">';
    const screen = await openMyLoansPage(
      api(() => Response.json([{ ...natten, title, author: '<b>Lea</b>' }])),
    );

    const table = await screen.findByRole('table');
    expect(within(table).getByText(title)).toBeTruthy();
    expect(table.querySelector('img, b')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });
});

// ASSUMPTION: POST /api/loans/:loanId/reports returns 201 after saving the report.
function reportApi(reportAnswer = () => new Response(null, { status: 201 })) {
  const answers = api();
  return vi.fn((url, options) => (options?.method === 'POST' ? reportAnswer() : answers(url)));
}

async function openReportDialog(screen, title = natten.title) {
  const bookLink = await screen.findByRole('link', { name: title });
  const row = within(bookLink.closest('tr'));
  fireEvent.click(row.getByRole('button', { name: 'Meld problem' }));
  const dialog = screen.getByRole('dialog', { name: 'Meld problem' });
  expect(dialog.open).toBe(true);
  return within(dialog);
}

function submittedReports(fetchApi) {
  return fetchApi.mock.calls.filter(([, options]) => options?.method === 'POST');
}

describe('loan problem dialog', () => {
  it('shows the selected book, the four choices and an optional note', async () => {
    const fetchApi = reportApi();
    const screen = await openMyLoansPage(fetchApi);
    const dialog = await openReportDialog(screen);

    expect(dialog.getByText(natten.title)).toBeTruthy();
    expect(dialog.getAllByRole('radio')).toEqual([
      dialog.getByRole('radio', { name: 'Mistet' }),
      dialog.getByRole('radio', { name: 'Ødelagt' }),
      dialog.getByRole('radio', { name: 'I stykker ved udlån' }),
      dialog.getByRole('radio', { name: 'Slidt' }),
    ]);
    const note = dialog.getByRole('textbox', { name: 'Note (valgfri)' });
    expect(note.required).toBe(false);
    expect(note.maxLength).toBe(2000);
    expect(dialog.getByRole('button', { name: 'Send melding' }).disabled).toBe(true);
    expect(submittedReports(fetchApi)).toHaveLength(0);
  });

  it.each([
    ['Mistet', 'lost_by_borrower', '  Bogen blev væk.  ', { note: 'Bogen blev væk.' }],
    ['Ødelagt', 'damaged_by_borrower', '', {}],
    ['I stykker ved udlån', 'damaged_at_loan', '   ', {}],
    ['Slidt', 'worn_out', 'Omslaget er slidt.', { note: 'Omslaget er slidt.' }],
  ])(
    'sends %s for the selected loan and shows confirmation',
    async (label, type, note, payload) => {
      const fetchApi = reportApi();
      const screen = await openMyLoansPage(fetchApi);
      const dialog = await openReportDialog(screen);

      fireEvent.click(dialog.getByRole('radio', { name: label }));
      fireEvent.input(dialog.getByRole('textbox', { name: 'Note (valgfri)' }), {
        target: { value: note },
      });
      fireEvent.click(dialog.getByRole('button', { name: 'Send melding' }));

      await shownText(dialog, 'Din melding er gemt');
      expect(submittedReports(fetchApi)).toEqual([
        [
          '/api/loans/loan-2/reports',
          expect.objectContaining({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, ...payload }),
          }),
        ],
      ]);
    },
  );

  it.each([
    ['an HTTP error', () => new Response(null, { status: 409 })],
    ['a network error', () => Promise.reject(new Error('Network unavailable'))],
  ])('preserves the form and allows a retry after %s', async (_label, fail) => {
    const answer = vi.fn(fail);
    const fetchApi = reportApi(answer);
    const screen = await openMyLoansPage(fetchApi);
    const dialog = await openReportDialog(screen);
    const choice = dialog.getByRole('radio', { name: 'Slidt' });
    const note = dialog.getByRole('textbox', { name: 'Note (valgfri)' });
    const send = dialog.getByRole('button', { name: 'Send melding' });

    fireEvent.click(choice);
    fireEvent.input(note, { target: { value: 'Ryggen er løs.' } });
    fireEvent.click(send);

    await shownText(dialog, 'Kunne ikke gemme din melding. Prøv igen.');
    expect(choice.checked).toBe(true);
    expect(note.value).toBe('Ryggen er løs.');
    expect(send.disabled).toBe(false);

    answer.mockImplementationOnce(() => new Response(null, { status: 201 }));
    fireEvent.click(send);
    await shownText(dialog, 'Din melding er gemt');
    expect(submittedReports(fetchApi)).toHaveLength(2);
  });

  it('submits only once while waiting and confirms after the response', async () => {
    const { promise, resolve } = Promise.withResolvers();
    const fetchApi = reportApi(() => promise);
    const screen = await openMyLoansPage(fetchApi);
    const dialog = await openReportDialog(screen);

    fireEvent.click(dialog.getByRole('radio', { name: 'Mistet' }));
    const send = dialog.getByRole('button', { name: 'Send melding' });
    fireEvent.click(send);
    expect(send.disabled).toBe(true);
    fireEvent.submit(send.form);
    expect(submittedReports(fetchApi)).toHaveLength(1);
    expect(dialog.queryByRole('status')).toBeNull();

    resolve(new Response(null, { status: 201 }));
    await shownText(dialog, 'Din melding er gemt');
  });

  it('returns focus on close and clears the previous report when opened for another loan', async () => {
    const screen = await openMyLoansPage(reportApi());
    const dialog = await openReportDialog(screen);
    fireEvent.click(dialog.getByRole('radio', { name: 'Slidt' }));
    fireEvent.input(dialog.getByRole('textbox', { name: 'Note (valgfri)' }), {
      target: { value: 'Ryggen er løs.' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Annuller' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    const row = within(screen.getByRole('link', { name: natten.title }).closest('tr'));
    expect(page.window.document.activeElement).toBe(
      row.getByRole('button', { name: 'Meld problem' }),
    );

    const reopened = await openReportDialog(screen, maanen.title);
    expect(reopened.getByText(maanen.title)).toBeTruthy();
    expect(reopened.getAllByRole('radio').every((radio) => !radio.checked)).toBe(true);
    expect(reopened.getByRole('textbox', { name: 'Note (valgfri)' }).value).toBe('');
  });
});

describe('reporting a loan as lost', () => {
  async function sendLost(screen) {
    const dialog = await openReportDialog(screen);
    fireEvent.click(dialog.getByRole('radio', { name: 'Mistet' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Send melding' }));
    return dialog;
  }

  it('asks for confirmation before sending Mistet', async () => {
    const fetchApi = reportApi();
    const screen = await openMyLoansPage(fetchApi);

    const dialog = await sendLost(screen);

    await shownText(dialog, 'Din melding er gemt');
    expect(page.window.confirm).toHaveBeenCalledTimes(1);
    expect(page.window.confirm.mock.calls[0][0]).toMatch(/mistet/i);
  });

  it('sends nothing and keeps the form when the member cancels the confirmation', async () => {
    const fetchApi = reportApi();
    const screen = await openMyLoansPage(fetchApi);
    page.window.confirm.mockReturnValue(false);

    const dialog = await sendLost(screen);

    expect(submittedReports(fetchApi)).toHaveLength(0);
    expect(dialog.getByRole('radio', { name: 'Mistet' }).checked).toBe(true);
    expect(dialog.getByRole('button', { name: 'Send melding' }).disabled).toBe(false);
  });

  it.each([
    ['Ødelagt', 'damaged_by_borrower'],
    ['I stykker ved udlån', 'damaged_at_loan'],
    ['Slidt', 'worn_out'],
  ])('does not ask for confirmation before sending %s', async (label) => {
    const screen = await openMyLoansPage(reportApi());
    const dialog = await openReportDialog(screen);

    fireEvent.click(dialog.getByRole('radio', { name: label }));
    fireEvent.click(dialog.getByRole('button', { name: 'Send melding' }));

    await shownText(dialog, 'Din melding er gemt');
    expect(page.window.confirm).not.toHaveBeenCalled();
  });

  it('removes the lost loan from the list and the count after the report is saved', async () => {
    const screen = await openMyLoansPage(reportApi());
    await screen.findByText('Maja Lund · 2 aktive lån');

    const dialog = await sendLost(screen);

    await shownText(dialog, 'Din melding er gemt');
    expect(screen.queryByRole('link', { name: natten.title })).toBeNull();
    expect(screen.getByRole('link', { name: maanen.title })).toBeTruthy();
    expect(screen.getByText('Maja Lund · 1 aktivt lån')).toBeTruthy();
  });

  it('keeps the loan in the list when a damage report is saved', async () => {
    const screen = await openMyLoansPage(reportApi());
    const dialog = await openReportDialog(screen);

    fireEvent.click(dialog.getByRole('radio', { name: 'Slidt' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Send melding' }));

    await shownText(dialog, 'Din melding er gemt');
    expect(screen.getByRole('link', { name: natten.title })).toBeTruthy();
  });

  it('keeps the loan in the list when the lost report fails', async () => {
    const screen = await openMyLoansPage(reportApi(() => new Response(null, { status: 409 })));

    const dialog = await sendLost(screen);

    await shownText(dialog, 'Kunne ikke gemme din melding. Prøv igen.');
    expect(screen.getByRole('link', { name: natten.title })).toBeTruthy();
  });
});
