import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/loans';
const first = {
  id: 'one',
  book: { title: 'Brev til en ø', author: 'Iben Vang' },
  borrower: { name: 'Alma Holm' },
  loanedAt: '2026-11-17T12:00:00Z',
};
const second = {
  id: 'two',
  book: { title: 'Stille vand', author: 'Bo Holm' },
  borrower: { name: 'Maja Lund' },
  loanedAt: '2026-11-20T08:00:00Z',
};
const detail = (loan) => Response.json({ ...loan, active: true, returnedAt: null });
let page;

async function openPage({
  list = () => Response.json([first, second]),
  read = (id) => detail(id === first.id ? first : second),
} = {}) {
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  vi.spyOn(page.window.Date, 'now').mockReturnValue(Date.parse('2026-11-20T14:00:00Z'));
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === path) return list();
    if (url.startsWith(path + '/')) return read(url.slice(path.length + 1));
    throw new Error(`Unexpected request to ${url}`);
  });
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-loans.js']) {
    expect(page.window.document.querySelector(`script[src="${asset}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  return within(page.window.document.body);
}

afterEach(() => page?.window.close());

describe('admin loans tab', () => {
  it('shows the loans in API order with borrower, date and duration and loads selected details', async () => {
    const screen = await openPage();
    expect(page.window.fetch).not.toHaveBeenCalledWith(path);
    screen.getByRole('button', { name: 'Udlån', exact: true }).click();
    const panel = within(screen.getByRole('region', { name: 'Udlån' }));
    const table = within(await panel.findByRole('table'));
    expect(
      table.getAllByRole('button').map((button) => button.querySelector('strong').textContent),
    ).toEqual([first.book.title, second.book.title]);
    expect(table.getByText('Alma Holm')).toBeTruthy();
    expect(table.getByText('17. nov. 2026')).toBeTruthy();
    expect(table.getByText('3 døgn')).toBeTruthy();
    expect(table.getByText('Under ét døgn')).toBeTruthy();
    expect(await panel.findByRole('heading', { name: first.book.title })).toBeTruthy();
    table.getByRole('button', { name: /Stille vand/ }).click();
    expect(await panel.findByRole('heading', { name: second.book.title })).toBeTruthy();
    expect(within(panel.getByRole('article')).getByText(second.borrower.name)).toBeTruthy();
    screen.getByRole('button', { name: 'Medlemmer', exact: true }).click();
    expect(screen.queryByRole('region', { name: 'Udlån' })).toBeNull();
  });

  it('shows an empty state without trying to open details', async () => {
    const screen = await openPage({ list: () => Response.json([]) });
    screen.getByRole('button', { name: 'Udlån', exact: true }).click();
    const panel = within(screen.getByRole('region', { name: 'Udlån' }));
    await vi.waitFor(() => expect(panel.getByText('Ingen aktive lån.').hidden).toBe(false));
    expect(page.window.fetch.mock.calls.some(([url]) => url.startsWith(path + '/'))).toBe(false);
  });

  it('offers retry after a list or detail error', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockImplementation(() => Response.json([first]));
    const read = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockImplementation(() => detail(first));
    const screen = await openPage({ list, read });
    const panelTab = screen.getByRole('button', { name: 'Udlån', exact: true });
    panelTab.click();
    expect((await screen.findByRole('alert')).textContent).toContain('Kunne ikke hente udlånene');
    panelTab.click();
    expect((await screen.findByRole('alert')).textContent).toContain('Kunne ikke hente lånet');
    screen.getByRole('button', { name: /Brev til en ø/ }).click();
    expect(await screen.findByRole('heading', { name: first.book.title })).toBeTruthy();
  });

  it('ignores a stale detail response after selecting another loan', async () => {
    let resolveFirst;
    const delayed = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const screen = await openPage({ read: (id) => (id === first.id ? delayed : detail(second)) });
    screen.getByRole('button', { name: 'Udlån', exact: true }).click();
    (await screen.findByRole('button', { name: /Stille vand/ })).click();
    expect(await screen.findByRole('heading', { name: second.book.title })).toBeTruthy();
    resolveFirst(detail(first));
    await setImmediate();
    expect(screen.queryByRole('heading', { name: first.book.title })).toBeNull();
    expect(screen.getByRole('heading', { name: second.book.title })).toBeTruthy();
  });
});
