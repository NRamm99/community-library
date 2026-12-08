import { readFileSync } from 'node:fs';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/reports';
const maja = { id: 'maja-id', name: 'Maja Lund', email: 'maja@example.test', role: 'user' };
const lost = {
  id: 'one',
  type: 'lost_by_borrower',
  createdAt: '2026-12-01T10:00:00.000Z',
  note: 'Faldt i havet',
  member: { id: 'maja-id', name: 'Maja Lund' },
  book: { id: 'book-1', title: 'Havet imellem os', author: 'Alma Beck' },
};
const worn = {
  id: 'two',
  type: 'worn_out',
  createdAt: '2026-11-17T12:00:00.000Z',
  note: null,
  member: { id: 'bo-id', name: 'Bo Holm' },
  book: { id: 'book-2', title: 'Stille vand', author: 'Lea Nørgaard' },
};
let page;

async function openPage({
  list = () => Response.json([lost, worn]),
  members = [{ ...maja, incidentCount: 2 }],
  memberReports = () => Response.json([lost]),
} = {}) {
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users') return Response.json(members);
    if (url === '/api/admin/books') return Response.json([]);
    if (url === '/api/auth/me') return Response.json({}, { status: 401 });
    if (url === `/api/admin/users/${maja.id}`) return Response.json({ ...maja, activeLoans: [] });
    if (url.startsWith(`/api/admin/users/${maja.id}/reports`)) return memberReports(url);
    if (url.startsWith(path)) return list(url);
    throw new Error(`Unexpected request to ${url}`);
  });
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-incidents.js']) {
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

const incidentRequests = () =>
  page.window.fetch.mock.calls.map(([url]) => url).filter((url) => url.startsWith(path));

afterEach(() => page?.window.close());

describe('admin incidents tab', () => {
  it('loads nothing until the tab is chosen', async () => {
    await openPage();

    expect(incidentRequests()).toEqual([]);
  });

  it('shows member, book, type, date and note for every incident in API order', async () => {
    const screen = await openPage();

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Hændelser' }));
    const table = within(await panel.findByRole('table'));
    expect(table.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Medlem',
      'Bog',
      'Type',
      'Dato',
      'Note',
    ]);
    expect(rowTexts(table)).toEqual([
      ['Maja Lund', 'Havet imellem os Alma Beck', 'Mistet', '1. dec. 2026', 'Faldt i havet'],
      ['Bo Holm', 'Stille vand Lea Nørgaard', 'Slidt', '17. nov. 2026', ''],
    ]);
    expect(incidentRequests()).toEqual([path]);
  });

  it('does not show the e-mail address of a member', async () => {
    const screen = await openPage({
      list: () =>
        Response.json([{ ...lost, member: { ...lost.member, email: 'maja@example.test' } }]),
    });

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = screen.getByRole('region', { name: 'Hændelser' });
    await within(panel).findByRole('table');
    expect(panel.textContent).not.toContain('maja@example.test');
  });

  it('asks for one type when a type is chosen in the filter', async () => {
    const screen = await openPage();
    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();
    const panel = within(screen.getByRole('region', { name: 'Hændelser' }));
    await panel.findByRole('table');

    const select = panel.getByRole('combobox', { name: 'Type' });
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Alle typer',
      'Mistet',
      'Ødelagt af låner',
      'I stykker ved udlån',
      'Slidt',
    ]);
    select.value = 'worn_out';
    select.dispatchEvent(new page.window.Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(incidentRequests()).toEqual([path, `${path}?type=worn_out`]));
  });

  it('shows a message instead of a table when there are no incidents', async () => {
    const screen = await openPage({ list: () => Response.json([]) });

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Hændelser' }));
    expect(await panel.findByText('Ingen hændelser.')).toBeTruthy();
    expect(panel.queryByRole('table')).toBeNull();
  });

  it('shows names, titles and notes as text, not as HTML', async () => {
    const html = '<img src=x onerror="window.hacked = true">';
    const screen = await openPage({
      list: () =>
        Response.json([
          {
            ...lost,
            note: html,
            member: { id: 'x', name: html },
            book: { id: 'y', title: html, author: '<b>Forfatter</b>' },
          },
        ]),
    });

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = screen.getByRole('region', { name: 'Hændelser' });
    await within(panel).findByRole('table');
    expect(panel.querySelector('img, b')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('shows Ukendt for a member or book that no longer exists', async () => {
    const screen = await openPage({
      list: () => Response.json([{ ...lost, member: null, book: null }]),
    });

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Hændelser' }));
    const table = within(await panel.findByRole('table'));
    expect(rowTexts(table)[0].slice(0, 2)).toEqual(['Ukendt', 'Ukendt']);
  });

  it.each([
    ['a 403 answer', () => Response.json({ error: 'Insufficient permissions' }, { status: 403 })],
    ['a 500 answer', () => Response.json({ error: 'Private details' }, { status: 500 })],
    ['an answer that is not a list', () => Response.json({ incidents: [] })],
    ['a failed request', () => Promise.reject(new Error('Private details'))],
  ])('shows a safe error and no table after %s', async (_case, answer) => {
    const screen = await openPage({ list: answer });

    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();

    const panel = within(screen.getByRole('region', { name: 'Hændelser' }));
    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(panel.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Private details')).toBeNull();
  });

  it('hides the incidents panel again when another tab is chosen', async () => {
    const screen = await openPage();
    screen.getByRole('button', { name: 'Hændelser', exact: true }).click();
    await within(screen.getByRole('region', { name: 'Hændelser' })).findByRole('table');

    screen.getByRole('button', { name: 'Medlemmer', exact: true }).click();

    expect(page.window.document.querySelector('#admin-incidents').hidden).toBe(true);
  });
});

describe('incidents of a member on the members tab', () => {
  it('shows the number of lost or damaged books in the column Mistet eller ødelagt', async () => {
    const screen = await openPage({
      members: [
        { ...maja, incidentCount: 2 },
        { id: 'bo-id', name: 'Bo Holm', email: 'bo@example.test', role: 'user' },
      ],
    });

    const table = within(await screen.findByRole('table'));
    expect(table.getAllByRole('columnheader').map((header) => header.textContent)).toContain(
      'Mistet eller ødelagt',
    );
    const counts = table
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[2].textContent);
    // A member without incidentCount counts as 0.
    expect(counts).toEqual(['2', '0']);
  });

  it('lists the incidents of the member in the member details', async () => {
    const screen = await openPage();
    const table = within(await screen.findByRole('table'));

    table.getByRole('button', { name: 'Vis detaljer for Maja Lund' }).click();

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    const items = await details.findAllByRole('listitem');
    expect(items.map((item) => item.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      'Mistet – Havet imellem os, 1. dec. 2026 – Faldt i havet',
    ]);
    expect(page.window.fetch).toHaveBeenCalledWith('/api/admin/users/maja-id/reports');
  });

  it('says Ingen hændelser. when the member has none', async () => {
    const screen = await openPage({ memberReports: () => Response.json([]) });
    const table = within(await screen.findByRole('table'));

    table.getByRole('button', { name: 'Vis detaljer for Maja Lund' }).click();

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    await vi.waitFor(() => expect(details.getByText('Ingen hændelser.').hidden).toBe(false));
  });

  it('shows a message but keeps the member details when the incidents cannot be fetched', async () => {
    const screen = await openPage({
      memberReports: () => Response.json({ error: 'Private details' }, { status: 500 }),
    });
    const table = within(await screen.findByRole('table'));

    table.getByRole('button', { name: 'Vis detaljer for Maja Lund' }).click();

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    expect(await details.findByRole('link', { name: 'Kontakt' })).toBeTruthy();
    await vi.waitFor(() =>
      expect(details.getByText(/kunne ikke hente hændelserne/i).hidden).toBe(false),
    );
    expect(screen.queryByText('Private details')).toBeNull();
  });
});
