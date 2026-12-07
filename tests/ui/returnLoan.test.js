import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const unknownPlacement = 'Jeg ved ikke, hvor den skal stå';
const normalPlacement = 'Jeg sætter bogen på dens faste hyldeplads';
const firstLoan = {
  id: 'loan-1',
  bookId: 'book-1',
  title: 'Månen over Møllegade',
  author: 'Sofie Holm',
  coverUrl: null,
  loanedAt: '2026-11-04T10:00:00.000Z',
  shelf: { code: 'A03', genre: 'Romaner' },
};
const secondLoan = {
  ...firstLoan,
  id: 'loan-2',
  bookId: 'book-2',
  title: 'Natten har øjne',
  shelf: null,
};

function api({
  loans = [firstLoan, secondLoan],
  returned = () => Response.json({ active: false }),
} = {}) {
  return vi.fn(async (url, options) => {
    if (url === '/api/me/loans') return Response.json(loans);
    if (url === '/api/auth/me') return Response.json({ name: 'Maja Lund' });
    if (url.startsWith('/api/loans/') && options?.method === 'POST') return returned();
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openPage(fetchApi = api(), waitForGreeting = true) {
  const { text } = await request(app).get('/mine-laan').expect(200);
  page = new JSDOM(text, { url: 'http://localhost/mine-laan', runScripts: 'outside-only' });
  // jsdom does not implement these native dialog APIs; browsers provide them.
  page.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  page.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new page.window.Event('close'));
  };
  page.window.fetch = fetchApi;
  const script = await request(app).get('/mine-laan.js').expect(200);
  page.window.eval(script.text);
  const screen = within(page.window.document.body);
  if (waitForGreeting) await screen.findByText(/Maja Lund · \d+ (aktivt|aktive) lån/);
  else await screen.findByRole('table');
  return screen;
}

async function openReturn(fetchApi = api(), title = firstLoan.title) {
  const screen = await openPage(fetchApi);
  const trigger = screen.getByRole('button', { name: `Aflever ${title}` });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Aflever bog' });
  return { screen, dialog, panel: within(dialog), trigger };
}

function chooseUnknown(panel) {
  fireEvent.click(panel.getByRole('radio', { name: unknownPlacement }));
}

function confirm(panel) {
  fireEvent.click(panel.getByRole('button', { name: 'Bekræft aflevering' }));
}

function returnCalls(fetchApi) {
  return fetchApi.mock.calls.filter(([url]) => url.startsWith('/api/loans/'));
}

afterEach(() => page?.window.close());

describe('returning a loan from Mine lån', () => {
  it('opens the selected book and shelf in a modal with normal placement selected', async () => {
    const { dialog, panel } = await openReturn();

    expect(dialog.open).toBe(true);
    expect(panel.getByText(firstLoan.title)).toBeTruthy();
    expect(panel.getByText('Hylde A03 – Romaner')).toBeTruthy();
    expect(panel.getByRole('radio', { name: normalPlacement }).checked).toBe(true);
    expect(panel.getByRole('radio', { name: unknownPlacement }).checked).toBe(false);
    expect(page.window.document.activeElement).toBe(
      panel.getByRole('radio', { name: normalPlacement }),
    );
  });

  it('shows the existing no-shelf text for a loan without a fixed shelf', async () => {
    const { panel } = await openReturn(api(), secondLoan.title);

    expect(panel.getByText(secondLoan.title)).toBeTruthy();
    expect(panel.getByText('Ingen hyldeplads registreret')).toBeTruthy();
  });

  it('returns with unknown placement as JSON and removes only that active loan', async () => {
    const fetchApi = api();
    const { screen, dialog, panel } = await openReturn(fetchApi);
    chooseUnknown(panel);

    confirm(panel);

    const message = await screen.findByRole('status');
    expect(message.textContent).toBe('Bogen er afleveret og afventer hyldeplads.');
    expect(returnCalls(fetchApi)).toEqual([
      [
        '/api/loans/loan-1/return',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ placement: 'unknown' }),
        },
      ],
    ]);
    expect(dialog.open).toBe(false);
    expect(screen.queryByRole('button', { name: `Aflever ${firstLoan.title}` })).toBeNull();
    expect(screen.getByRole('button', { name: `Aflever ${secondLoan.title}` })).toBeTruthy();
    expect(screen.getByText('Maja Lund · 1 aktivt lån')).toBeTruthy();
    expect(page.window.document.activeElement).toBe(message);
  });

  it('keeps the normal return request compatible with BRU-09 and sends no body', async () => {
    const fetchApi = api();
    const { screen, panel } = await openReturn(fetchApi);

    confirm(panel);

    expect((await screen.findByRole('status')).textContent).toBe('Bogen er afleveret.');
    expect(returnCalls(fetchApi)).toEqual([['/api/loans/loan-1/return', { method: 'POST' }]]);
  });

  it('cancels without a request, restores focus and resets the choice next time', async () => {
    const fetchApi = api();
    const { screen, dialog, panel, trigger } = await openReturn(fetchApi);
    chooseUnknown(panel);

    panel.getByRole('button', { name: 'Annuller' }).click();

    expect(dialog.open).toBe(false);
    expect(page.window.document.activeElement).toBe(trigger);
    expect(returnCalls(fetchApi)).toEqual([]);
    screen.getByRole('button', { name: `Aflever ${firstLoan.title}` }).click();
    expect(panel.getByRole('radio', { name: normalPlacement }).checked).toBe(true);
    expect(panel.getByRole('radio', { name: unknownPlacement }).checked).toBe(false);
  });

  it('prevents duplicate submits and cancellation while the request is pending', async () => {
    let finish;
    const fetchApi = api({
      returned: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const { screen, dialog, panel } = await openReturn(fetchApi);
    chooseUnknown(panel);
    confirm(panel);
    fireEvent.submit(dialog.querySelector('form'));

    expect(returnCalls(fetchApi)).toHaveLength(1);
    expect(panel.getByRole('button', { name: 'Bekræft aflevering' }).disabled).toBe(true);
    expect(panel.getByRole('button', { name: 'Annuller' }).disabled).toBe(true);
    const cancel = new page.window.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    finish(Response.json({ active: false }));
    await screen.findByRole('status');
    expect(dialog.open).toBe(false);
  });

  it('updates the count and empty state after returning the last loan', async () => {
    const { screen, panel } = await openReturn(api({ loans: [firstLoan] }));
    chooseUnknown(panel);
    confirm(panel);
    await screen.findByRole('status');

    expect(screen.getByText('Maja Lund · 0 aktive lån')).toBeTruthy();
    expect(screen.getByText('Du har ingen aktive lån').hidden).toBe(false);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('keeps the reduced loan count when a delayed greeting arrives after a fast return', async () => {
    let finishGreeting;
    const answers = api();
    const fetchApi = vi.fn((url, options) =>
      url === '/api/auth/me'
        ? new Promise((resolve) => {
            finishGreeting = resolve;
          })
        : answers(url, options),
    );
    const screen = await openPage(fetchApi, false);
    screen.getByRole('button', { name: `Aflever ${firstLoan.title}` }).click();
    confirm(within(screen.getByRole('dialog', { name: 'Aflever bog' })));
    await screen.findByRole('status');
    expect(screen.getByText('1 aktivt lån')).toBeTruthy();

    finishGreeting(Response.json({ name: 'Maja Lund' }));

    expect(await screen.findByText('Maja Lund · 1 aktivt lån')).toBeTruthy();
    expect(screen.queryByText('Maja Lund · 2 aktive lån')).toBeNull();
  });

  it.each([400, 401, 403, 404, 409, 500])(
    'retains the selection after HTTP %s and permits retry',
    async (status) => {
      const returned = vi
        .fn()
        .mockImplementationOnce(() =>
          Response.json({ error: 'Private server details' }, { status }),
        )
        .mockImplementationOnce(() => Response.json({ active: false }));
      const fetchApi = api({ returned });
      const { screen, dialog, panel } = await openReturn(fetchApi);
      chooseUnknown(panel);
      confirm(panel);

      const message = await panel.findByRole('alert');
      expect(message.textContent).not.toContain('Private server details');
      expect(dialog.open).toBe(true);
      expect(panel.getByRole('radio', { name: unknownPlacement }).checked).toBe(true);
      expect(panel.getByRole('button', { name: 'Bekræft aflevering' }).disabled).toBe(false);
      expect(screen.getByRole('button', { name: `Aflever ${firstLoan.title}` })).toBeTruthy();
      confirm(panel);
      await screen.findByRole('status');
      expect(returnCalls(fetchApi)).toHaveLength(2);
      expect(dialog.open).toBe(false);
    },
  );

  it('retains the dialog and safe error text after a network failure', async () => {
    const { dialog, panel } = await openReturn(
      api({ returned: () => Promise.reject(new Error('Private server details')) }),
    );
    chooseUnknown(panel);
    confirm(panel);

    expect((await panel.findByRole('alert')).textContent).toBe(
      'Kunne ikke aflevere bogen. Prøv igen.',
    );
    expect(dialog.open).toBe(true);
    expect(panel.getByRole('radio', { name: unknownPlacement }).checked).toBe(true);
  });

  it('displays the loan title and shelf as text rather than HTML', async () => {
    const title = '<img src=x onerror="window.hacked=true">';
    const unsafe = { ...firstLoan, title, shelf: { code: '<b>A03</b>', genre: 'Romaner' } };
    const { dialog, panel } = await openReturn(api({ loans: [unsafe] }), title);

    expect(panel.getByText(title)).toBeTruthy();
    expect(panel.getByText('Hylde <b>A03</b> – Romaner')).toBeTruthy();
    expect(dialog.querySelector('img, b')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });
});
