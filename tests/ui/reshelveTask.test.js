import { readFileSync } from 'node:fs';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const openUrl = '/api/notifications?status=open&view=volunteer-tasks';
const handledUrl = '/api/notifications?status=handled&view=volunteer-tasks';
const reshelve = {
  id: 'task-2',
  type: 'needs_reshelving',
  referenceType: 'book',
  referenceId: 'book-2',
  book: {
    title: 'En sommer med citrus',
    author: 'Iben Vester',
    coverUrl: null,
    shelf: { code: 'A02', genre: 'Romaner' },
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  handledAt: null,
};
const findBook = {
  ...reshelve,
  id: 'task-1',
  type: 'not_on_shelf',
  referenceType: 'report',
  referenceId: 'report-1',
  book: { ...reshelve.book, title: 'Atlas over små ting' },
};
const reshelveUrl = '/api/books/book-2/reshelve';

// The lists change after a successful PATCH, as they do on the server.
function api({ answer = () => Response.json({ id: 'book-2', status: 'available' }) } = {}) {
  let done = false;
  return vi.fn(async (url, options) => {
    if (options?.method === 'PATCH') {
      const response = await answer();
      done = response.ok;
      return response;
    }
    if (url === openUrl) return Response.json(done ? [findBook] : [reshelve, findBook]);
    if (url === handledUrl) {
      return Response.json(done ? [{ ...reshelve, handledAt: '2026-12-08T10:00:00.000Z' }] : []);
    }
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function loadedPage(fetchApi = api()) {
  const html = readFileSync(
    new URL('../../src/views/volunteerTasks.html', import.meta.url),
    'utf8',
  );
  page = new JSDOM(html, { url: 'http://localhost/frivillig', runScripts: 'outside-only' });
  const { text } = await request(app).get('/volunteer-tasks.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.confirm = vi.fn(() => true);
  page.window.eval(text);
  const screen = within(page.window.document.body);
  await screen.findByRole('tab', { name: 'Åbne (2)' });
  return screen;
}

const patches = (fetchApi) => fetchApi.mock.calls.filter(([, o]) => o?.method === 'PATCH');

afterEach(() => page?.window.close());

describe('registering a book as reshelved', () => {
  it('shows Sat på plads for an open Sæt på plads task', async () => {
    const screen = await loadedPage();

    expect(screen.getByRole('button', { name: 'Sat på plads' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Markér som fundet' })).toBeNull();
  });

  it('shows the Find bogen buttons and not Sat på plads for a Find bogen task', async () => {
    const screen = await loadedPage();

    fireEvent.click(screen.getByRole('button', { name: 'Vis opgave for Atlas over små ting' }));

    expect(screen.getByRole('button', { name: 'Markér som fundet' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sat på plads' })).toBeNull();
  });

  it('sends the request without asking and moves the task to Afsluttede', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);

    fireEvent.click(screen.getByRole('button', { name: 'Sat på plads' }));

    await screen.findByRole('tab', { name: 'Åbne (1)' });
    expect(page.window.confirm).not.toHaveBeenCalled();
    expect(patches(fetchApi)).toEqual([
      [reshelveUrl, expect.objectContaining({ method: 'PATCH' })],
    ]);
    fireEvent.click(screen.getByRole('tab', { name: 'Afsluttede' }));
    expect(
      await within(screen.getByRole('tabpanel')).findByRole('button', {
        name: 'Vis opgave for En sommer med citrus',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sat på plads' })).toBeNull();
  });

  it.each([
    ['an HTTP error', () => new Response(null, { status: 409 })],
    ['a network error', () => Promise.reject(new Error('Network unavailable'))],
  ])('keeps the task open and shows an error after %s', async (_label, fail) => {
    const screen = await loadedPage(api({ answer: fail }));

    fireEvent.click(screen.getByRole('button', { name: 'Sat på plads' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke afslutte/i);
    expect(screen.getByRole('tab', { name: 'Åbne (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sat på plads' }).disabled).toBe(false);
  });

  it('sends only one request while waiting for the answer', async () => {
    const { promise, resolve } = Promise.withResolvers();
    const fetchApi = api({ answer: () => promise });
    const screen = await loadedPage(fetchApi);
    const button = screen.getByRole('button', { name: 'Sat på plads' });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(patches(fetchApi)).toHaveLength(1);
    expect(button.disabled).toBe(true);
    resolve(Response.json({ id: 'book-2', status: 'available' }));
    await screen.findByRole('tab', { name: 'Åbne (1)' });
  });
});
