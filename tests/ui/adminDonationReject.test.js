import { readFileSync } from 'node:fs';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/donations';
const first = {
  id: 'donation-one',
  title: 'Brev til en ø',
  author: 'Iben Vang',
  status: 'pending',
  createdAt: '2026-11-17T12:00:00Z',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
  donor: { name: 'Alma Holm' },
};
const second = { ...first, id: 'donation-two', title: 'Fra frø til fællesskab', author: 'Noah Ry' };
let page;

function rejectedResponse(id, state) {
  state.pending = state.pending.filter((donation) => donation.id !== id);
  return Response.json({ id, status: 'rejected' });
}

async function openPage({ reject = rejectedResponse, confirmed = true } = {}) {
  const state = { pending: [first, second] };
  const fetchApi = vi.fn(async (url, options) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === '/api/auth/me') return Response.json({ id: 'admin', role: 'admin' });
    if (url === '/api/notifications') return Response.json([]);
    if (url === '/api/shelves') return Response.json([]);
    if (url === path) return Response.json(state.pending);
    if (url.startsWith(path + '/')) {
      const suffix = url.slice(path.length + 1);
      if (suffix.endsWith('/reject') && options?.method === 'PATCH') {
        return reject(suffix.slice(0, -'/reject'.length), state);
      }
      return Response.json(state.pending.find(({ id }) => id === suffix));
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = fetchApi;
  page.window.confirm = vi.fn(() => confirmed);
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-donations.js']) {
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  const screen = within(page.window.document.body);
  (await screen.findByRole('button', { name: /^Donationer \(\d+\)$/ })).click();
  const panel = within(screen.getByRole('region', { name: 'Donationer' }));
  await panel.findByRole('heading', { name: first.title });
  return { screen, panel, fetchApi, confirm: page.window.confirm };
}

function rejectRequests(fetchApi) {
  return fetchApi.mock.calls.filter(([, options]) => options?.method === 'PATCH');
}

afterEach(() => page?.window.close());

describe('rejecting a donation on the administration page', () => {
  it('asks for confirmation, sends the rejection and shows the next donation', async () => {
    const { screen, panel, fetchApi, confirm } = await openPage();

    panel.getByRole('button', { name: 'Afvis' }).click();

    expect(await panel.findByText(/donationen er afvist/i)).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(rejectRequests(fetchApi).map(([url]) => url)).toEqual([`${path}/${first.id}/reject`]);
    expect(await screen.findByRole('button', { name: 'Donationer (1)' })).toBeTruthy();
    expect(await panel.findByRole('heading', { name: second.title })).toBeTruthy();
    expect(panel.queryByRole('button', { name: new RegExp(first.title) })).toBeNull();
  });

  it('sends nothing when the admin cancels the confirmation', async () => {
    const { panel, fetchApi } = await openPage({ confirmed: false });

    panel.getByRole('button', { name: 'Afvis' }).click();

    expect(rejectRequests(fetchApi)).toEqual([]);
    expect(panel.queryByText(/donationen er afvist/i)).toBeNull();
    expect(panel.getByRole('heading', { name: first.title })).toBeTruthy();
  });

  it('announces an already processed donation and refreshes the list', async () => {
    const { screen, panel } = await openPage({
      reject: (id, state) => {
        state.pending = state.pending.filter((donation) => donation.id !== id);
        return Response.json({ error: 'Donation already processed' }, { status: 409 });
      },
    });

    panel.getByRole('button', { name: 'Afvis' }).click();

    expect((await panel.findByRole('alert')).textContent).toMatch(/allerede behandlet/i);
    expect(await screen.findByRole('button', { name: 'Donationer (1)' })).toBeTruthy();
  });

  it('shows an error and keeps the donation when the request fails', async () => {
    const { panel } = await openPage({ reject: () => Promise.reject(new Error('Network')) });

    panel.getByRole('button', { name: 'Afvis' }).click();

    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke afvise/i);
    expect(panel.getByRole('heading', { name: first.title })).toBeTruthy();
    expect(panel.getByRole('button', { name: 'Afvis' }).disabled).toBe(false);
  });

  it('disables the button while the request is pending and ignores repeat clicks', async () => {
    let finish;
    const { panel, fetchApi } = await openPage({
      reject: (id, state) =>
        new Promise((resolve) => {
          finish = () => resolve(rejectedResponse(id, state));
        }),
    });
    const button = panel.getByRole('button', { name: 'Afvis' });

    button.click();
    await vi.waitFor(() => expect(button.disabled).toBe(true));
    button.click();
    finish();

    expect(await panel.findByText(/donationen er afvist/i)).toBeTruthy();
    expect(rejectRequests(fetchApi)).toHaveLength(1);
  });
});
