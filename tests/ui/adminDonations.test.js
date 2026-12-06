import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/donations';
const first = {
  id: 'one',
  title: 'Brev til en ø',
  author: 'Iben Vang',
  createdAt: '2026-11-17T12:00:00Z',
};
const second = {
  id: 'two',
  title: 'Fra frø til fællesskab',
  author: 'Noah Ry',
  createdAt: '2026-11-15T12:00:00Z',
};
const detail = {
  ...first,
  publicationYear: 2023,
  description: 'En brevroman.',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
  donor: { name: 'Alma Holm' },
};
let page;

async function openPage({
  list = () => Response.json([first, second]),
  notifications = () => Response.json([]),
  read = (id) =>
    Response.json(
      id === first.id
        ? detail
        : { ...second, genre: 'Natur', type: 'nonfiction', ageGroup: 'Voksne', donor: null },
    ),
} = {}) {
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === path) return list();
    if (url === '/api/notifications') return notifications();
    if (url.startsWith(path + '/')) return read(url.slice(path.length + 1));
    throw new Error(`Unexpected request to ${url}`);
  });
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-donations.js']) {
    expect(page.window.document.querySelector(`script[src="${asset}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  return within(page.window.document.body);
}

afterEach(() => page?.window.close());

describe('admin donations tab', () => {
  it('refreshes the count on focus and only marks rows with an open donation notification', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(Response.json([second]))
      .mockImplementation(() => Response.json([first, second]));
    const screen = await openPage({
      list,
      notifications: () =>
        Response.json([
          {
            audience: 'admin',
            type: 'new_donation',
            referenceType: 'donation',
            referenceId: first.id,
            handledAt: null,
          },
          {
            audience: 'volunteer',
            type: 'not_on_shelf',
            referenceType: 'report',
            referenceId: second.id,
            handledAt: null,
          },
        ]),
    });
    expect(await screen.findByRole('button', { name: 'Donationer (1)' })).toBeTruthy();
    await setImmediate();
    page.window.dispatchEvent(new page.window.Event('focus'));
    const tab = await screen.findByRole('button', { name: 'Donationer (2)' });
    expect(screen.queryByRole('region', { name: 'Donationer' })).toBeNull();
    tab.click();
    expect(await screen.findByRole('button', { name: /Brev til en ø.*Ny/ })).toBeTruthy();
    const older = screen.getByRole('button', { name: /Fra frø til fællesskab/ });
    expect(within(older).queryByText('Ny')).toBeNull();
  });

  it('counts the list, formats the dates and lets the admin switch between details', async () => {
    const screen = await openPage();
    const tab = await screen.findByRole('button', { name: 'Donationer (2)' });
    expect(screen.queryByRole('region', { name: 'Donationer' })).toBeNull();
    tab.click();

    const panel = within(screen.getByRole('region', { name: 'Donationer' }));
    expect(screen.queryByRole('heading', { name: 'Medlemmer og roller' })).toBeNull();
    const table = within(await panel.findByRole('table'));
    expect(table.getAllByRole('row')).toHaveLength(3);
    expect(table.getByText('17. nov. 2026')).toBeTruthy();
    expect(await panel.findByRole('heading', { name: first.title })).toBeTruthy();
    expect(panel.getByText('Iben Vang · 2023')).toBeTruthy();
    expect(panel.getByText('Roman · Fiktion')).toBeTruthy();
    expect(panel.getByText('Alma Holm')).toBeTruthy();

    table.getByRole('button', { name: new RegExp(second.title) }).click();
    expect(await panel.findByRole('heading', { name: second.title })).toBeTruthy();
    expect(panel.getByText('Ukendt donor')).toBeTruthy();
    expect(panel.queryByText('Alma Holm')).toBeNull();
    screen.getByRole('button', { name: 'Bogsamling' }).click();
    expect(screen.queryByRole('region', { name: 'Donationer' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Bogsamling' })).toBeTruthy();
  });

  it('shows zero and an empty state without trying to open details', async () => {
    const screen = await openPage({ list: () => Response.json([]) });
    (await screen.findByRole('button', { name: 'Donationer (0)' })).click();
    expect(await screen.findByText('Ingen afventende donationer.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(page.window.fetch.mock.calls.some(([url]) => url.startsWith(path + '/'))).toBe(false);
  });

  it('shows a list error and lets the admin retry from the tab', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockImplementation(() => Response.json([]));
    const screen = await openPage({ list });
    const tab = screen.getByRole('button', { name: 'Donationer', exact: true });
    tab.click();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Kunne ikke hente donationerne');
    tab.click();
    expect(await screen.findByRole('button', { name: 'Donationer (0)' })).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('keeps the most recently selected donation when a previous request completes later', async () => {
    let finishFirst;
    const firstResponse = new Promise((resolve) => {
      finishFirst = resolve;
    });
    const screen = await openPage({
      read: (id) => (id === first.id ? firstResponse : Response.json(second)),
    });
    (await screen.findByRole('button', { name: 'Donationer (2)' })).click();
    (await screen.findByRole('button', { name: new RegExp(second.title) })).click();
    expect(await screen.findByRole('heading', { name: second.title })).toBeTruthy();
    finishFirst(Response.json(detail));
    await setImmediate();
    expect(screen.getByRole('heading', { name: second.title })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: first.title })).toBeNull();
  });
});
