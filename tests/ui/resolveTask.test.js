import { readFileSync } from 'node:fs';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const openUrl = '/api/notifications?status=open&view=volunteer-tasks';
const handledUrl = '/api/notifications?status=handled&view=volunteer-tasks';
const findBook = {
  id: 'task-1',
  type: 'not_on_shelf',
  referenceType: 'report',
  referenceId: 'report-1',
  book: {
    title: 'Atlas over små ting',
    author: 'Milo Berg',
    coverUrl: null,
    shelf: { code: 'D01', genre: 'Børnebøger' },
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  handledAt: null,
};
const reshelve = {
  ...findBook,
  id: 'task-2',
  type: 'needs_reshelving',
  referenceType: 'book',
  referenceId: 'book-2',
  book: { title: 'En sommer med citrus', author: 'Iben Vester', coverUrl: null, shelf: null },
};
const resolveUrl = '/api/reports/report-1/resolve';

// The lists change after a successful PATCH, as they do on the server.
function api({ resolve = () => Response.json({ id: 'report-1' }) } = {}) {
  let resolved = false;
  return vi.fn(async (url, options) => {
    if (options?.method === 'PATCH') {
      const answer = await resolve();
      resolved = answer.ok;
      return answer;
    }
    if (url === openUrl) return Response.json(resolved ? [reshelve] : [findBook, reshelve]);
    if (url === handledUrl) {
      return Response.json(
        resolved ? [{ ...findBook, handledAt: '2026-12-08T10:00:00.000Z' }] : [],
      );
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

describe('resolving a Find bogen task', () => {
  it('shows both buttons for an open Find bogen task', async () => {
    const screen = await loadedPage();

    expect(screen.getByRole('button', { name: 'Markér som fundet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Markér som væk' })).toBeTruthy();
  });

  it('shows no buttons for a Sæt på plads task', async () => {
    const screen = await loadedPage();

    fireEvent.click(screen.getByRole('button', { name: 'Vis opgave for En sommer med citrus' }));

    expect(screen.queryByRole('button', { name: 'Markér som fundet' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Markér som væk' })).toBeNull();
  });

  it('shows no buttons on a finished task', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);
    fireEvent.click(screen.getByRole('button', { name: 'Markér som fundet' }));
    await screen.findByRole('tab', { name: 'Åbne (1)' });

    fireEvent.click(screen.getByRole('tab', { name: 'Afsluttede' }));

    await within(screen.getByRole('tabpanel')).findByText('Afsluttet den 8. december 2026');
    expect(screen.queryByRole('button', { name: 'Markér som fundet' })).toBeNull();
  });

  it('sends found without asking and moves the task to Afsluttede', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);

    fireEvent.click(screen.getByRole('button', { name: 'Markér som fundet' }));

    await screen.findByRole('tab', { name: 'Åbne (1)' });
    expect(page.window.confirm).not.toHaveBeenCalled();
    expect(patches(fetchApi)).toEqual([
      [
        resolveUrl,
        expect.objectContaining({
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resolution: 'found' }),
        }),
      ],
    ]);
    fireEvent.click(screen.getByRole('tab', { name: 'Afsluttede' }));
    expect(
      await within(screen.getByRole('tabpanel')).findByRole('button', {
        name: 'Vis opgave for Atlas over små ting',
      }),
    ).toBeTruthy();
  });

  it('asks for confirmation and then sends lost', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);

    fireEvent.click(screen.getByRole('button', { name: 'Markér som væk' }));

    await screen.findByRole('tab', { name: 'Åbne (1)' });
    expect(page.window.confirm).toHaveBeenCalledTimes(1);
    expect(JSON.parse(patches(fetchApi)[0][1].body)).toEqual({ resolution: 'lost' });
  });

  it('sends nothing when the volunteer cancels the confirmation', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);
    page.window.confirm.mockReturnValue(false);

    fireEvent.click(screen.getByRole('button', { name: 'Markér som væk' }));

    expect(patches(fetchApi)).toHaveLength(0);
    expect(screen.getByRole('tab', { name: 'Åbne (2)' })).toBeTruthy();
  });

  it.each([
    ['an HTTP error', () => new Response(null, { status: 409 })],
    ['a network error', () => Promise.reject(new Error('Network unavailable'))],
  ])('keeps the task open and shows an error after %s', async (_label, fail) => {
    const screen = await loadedPage(api({ resolve: fail }));

    fireEvent.click(screen.getByRole('button', { name: 'Markér som fundet' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke afslutte/i);
    expect(screen.getByRole('tab', { name: 'Åbne (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Markér som fundet' }).disabled).toBe(false);
  });

  it('sends only one request while waiting for the answer', async () => {
    const { promise, resolve } = Promise.withResolvers();
    const fetchApi = api({ resolve: () => promise });
    const screen = await loadedPage(fetchApi);
    const found = screen.getByRole('button', { name: 'Markér som fundet' });

    fireEvent.click(found);
    fireEvent.click(found);
    fireEvent.click(screen.getByRole('button', { name: 'Markér som væk' }));

    expect(patches(fetchApi)).toHaveLength(1);
    expect(found.disabled).toBe(true);
    resolve(Response.json({ id: 'report-1' }));
    await screen.findByRole('tab', { name: 'Åbne (1)' });
  });
});
