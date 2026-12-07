import { within } from '@testing-library/dom';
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
  page.window.fetch = fetchApi;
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
    ).toEqual(['Bog', 'Lånt den', 'Fast hyldeplads', 'Handling']);
    expect(rowTexts(table)).toEqual([
      [
        'Månen over Møllegade Sofie Holm',
        longDate(maanen.loanedAt),
        'Hylde A03 – Romaner',
        'Aflever',
      ],
      [
        'Natten har øjne Lea Nørgaard',
        longDate(natten.loanedAt),
        'Ingen hyldeplads registreret',
        'Aflever',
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
