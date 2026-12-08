import { readFileSync } from 'node:fs';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/books/lost';
const lent = {
  id: 'one',
  title: 'Havet imellem os',
  author: 'Alma Beck',
  shelf: { code: 'A02', genre: 'Romaner' },
  lostAt: '2026-12-01T10:00:00.000Z',
  reason: 'lost_by_borrower',
};
const missing = {
  id: 'two',
  title: 'Natten har øjne',
  author: 'Lea Nørgaard',
  shelf: null,
  lostAt: '2026-11-17T12:00:00.000Z',
  reason: 'not_found',
};
const unknown = { ...missing, id: 'three', title: 'Uden melding', lostAt: null, reason: null };
let page;

async function openPage({ list = () => Response.json([lent, missing, unknown]) } = {}) {
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === path) return list();
    throw new Error(`Unexpected request to ${url}`);
  });
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-lost-books.js']) {
    expect(page.window.document.querySelector(`script[src="${asset}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  return within(page.window.document.body);
}

const rowTexts = (table) =>
  table
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()),
    );

afterEach(() => page?.window.close());

describe('admin lost books tab', () => {
  it('loads nothing until the tab is chosen', async () => {
    await openPage();

    expect(page.window.fetch).not.toHaveBeenCalledWith(path);
  });

  it('shows title, author, shelf, date and reason for every book in API order', async () => {
    const screen = await openPage();

    screen.getByRole('button', { name: 'Forsvundne', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Forsvundne' }));
    const table = within(await panel.findByRole('table'));
    expect(table.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Bog',
      'Hylde',
      'Dato',
      'Årsag',
    ]);
    expect(rowTexts(table)).toEqual([
      ['Havet imellem os Alma Beck', 'Hylde A02 – Romaner', '1. dec. 2026', 'Mistet af låner'],
      [
        'Natten har øjne Lea Nørgaard',
        'Ingen hyldeplads registreret',
        '17. nov. 2026',
        'Ikke fundet',
      ],
      ['Uden melding Lea Nørgaard', 'Ingen hyldeplads registreret', 'Ukendt', 'Ukendt årsag'],
    ]);
  });

  it('shows an empty state when no book is lost', async () => {
    const screen = await openPage({ list: () => Response.json([]) });

    screen.getByRole('button', { name: 'Forsvundne', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Forsvundne' }));
    await vi.waitFor(() => expect(panel.getByText('Ingen bøger er væk.').hidden).toBe(false));
    expect(panel.queryByRole('table')).toBeNull();
  });

  it.each([
    ['a 500 answer', () => Response.json({}, { status: 500 })],
    ['an answer that is not a list', () => Response.json({ books: [] })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])(
    'shows an error after %s and loads again when the tab is chosen again',
    async (_label, fail) => {
      const list = vi
        .fn()
        .mockImplementationOnce(fail)
        .mockImplementation(() => Response.json([lent]));
      const screen = await openPage({ list });
      const tab = screen.getByRole('button', { name: 'Forsvundne', exact: true });

      tab.click();
      expect((await screen.findByRole('alert')).textContent).toContain('Kunne ikke hente');
      tab.click();

      expect(await screen.findByText('Havet imellem os')).toBeTruthy();
    },
  );

  it('shows titles as text, not as HTML', async () => {
    const title = '<img src=x onerror="window.hacked = true">';
    const screen = await openPage({ list: () => Response.json([{ ...lent, title }]) });

    screen.getByRole('button', { name: 'Forsvundne', exact: true }).click();

    const table = await screen.findByRole('table');
    expect(within(table).getByText(title)).toBeTruthy();
    expect(table.querySelector('img')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('hides the panel when another tab is chosen', async () => {
    const screen = await openPage();
    screen.getByRole('button', { name: 'Forsvundne', exact: true }).click();
    await screen.findByRole('table');

    screen.getByRole('button', { name: 'Medlemmer', exact: true }).click();

    expect(screen.queryByRole('region', { name: 'Forsvundne' })).toBeNull();
  });
});
