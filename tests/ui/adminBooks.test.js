import { readFileSync } from 'node:fs';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const administrationView = readFileSync(
  new URL('../../src/views/administration.html', import.meta.url),
  'utf8',
);
let page;

const book = {
  id: 'book-1',
  title: 'Stille vand',
  author: 'Bo Holm',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
  publicationYear: 2020,
  description: 'En roman.',
  coverUrl: null,
  status: 'on_loan',
  shelf: { code: 'A01', genre: 'Romaner' },
};

function api({ books = [book], update = (input) => Response.json({ ...book, ...input }) } = {}) {
  return vi.fn(async (url, options) => {
    if (url === '/api/admin/users') return Response.json([]);
    if (url === '/api/admin/books' && !options) return Response.json(books);
    if (url === `/api/admin/books/${book.id}` && options?.method === 'PATCH') {
      return update(JSON.parse(options.body));
    }
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openPage(fetchApi = api()) {
  page = new JSDOM(administrationView, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = fetchApi;
  for (const path of ['/administration.js', '/admin-books.js']) {
    expect(page.window.document.querySelector(`script[src="${path}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(path).expect(200);
    page.window.eval(text);
  }
  return within(page.window.document.body);
}

async function openBooks(fetchApi = api()) {
  const screen = await openPage(fetchApi);
  screen.getByRole('button', { name: 'Bogsamling', exact: true }).click();
  const panel = within(screen.getByRole('region', { name: 'Bogsamling' }));
  await panel.findByRole('button', { name: `Redigér ${book.title}` });
  return { screen, panel };
}

async function openEditor(fetchApi = api()) {
  const { screen, panel } = await openBooks(fetchApi);
  panel.getByRole('button', { name: `Redigér ${book.title}` }).click();
  return { screen, panel, form: panel.getByRole('form', { name: 'Redigér bog' }) };
}

afterEach(() => page?.window.close());

describe('admin book collection', () => {
  it('only loads the collection when its tab is selected and switches back to members', async () => {
    const fetchApi = api();
    const screen = await openPage(fetchApi);
    expect(fetchApi).not.toHaveBeenCalledWith('/api/admin/books');
    expect(screen.queryByRole('region', { name: 'Bogsamling' })).toBeNull();

    const booksTab = screen.getByRole('button', { name: 'Bogsamling', exact: true });
    booksTab.click();

    const panel = screen.getByRole('region', { name: 'Bogsamling' });
    expect(
      await within(panel).findByRole('button', { name: `Redigér ${book.title}` }),
    ).toBeTruthy();
    expect(booksTab.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('heading', { name: 'Medlemmer og roller' })).toBeNull();
    screen.getByRole('button', { name: 'Medlemmer', exact: true }).click();
    expect(screen.getByRole('heading', { name: 'Medlemmer og roller' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Bogsamling' })).toBeNull();
  });

  it('shows book metadata safely as text and leaves shelf and status read-only', async () => {
    const title = '<img src=x onerror="window.hacked = true">';
    const { panel } = await openBooks(api({ books: [book, { ...book, id: 'book-2', title }] }));
    expect(panel.getByText(title)).toBeTruthy();
    expect(panel.getAllByText('Udlånt')).toHaveLength(2);
    expect(panel.getAllByText('Hylde A01 – Romaner')).toHaveLength(2);
    expect(page.window.document.querySelector('#admin-books img')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('shows an empty state without a table', async () => {
    const screen = await openPage(api({ books: [] }));
    screen.getByRole('button', { name: 'Bogsamling', exact: true }).click();
    const panel = within(screen.getByRole('region', { name: 'Bogsamling' }));
    expect(await panel.findByText('Ingen bøger i samlingen endnu.')).toBeTruthy();
    expect(panel.queryByRole('table')).toBeNull();
  });

  it.each([401, 403, 500])('shows a loading error after HTTP %s', async (status) => {
    const fetchApi = vi.fn(async (url) =>
      url === '/api/admin/users'
        ? Response.json([])
        : Response.json({ error: 'Request failed' }, { status }),
    );
    const screen = await openPage(fetchApi);
    screen.getByRole('button', { name: 'Bogsamling', exact: true }).click();
    const panel = within(screen.getByRole('region', { name: 'Bogsamling' }));
    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke hente bøgerne/i);
    expect(panel.queryByRole('table')).toBeNull();
  });

  it('opens the selected metadata and sends only the changed title', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    expect(panel.getByLabelText('Titel').value).toBe(book.title);
    expect(panel.getByLabelText('Forfatter').value).toBe(book.author);
    expect(panel.getByLabelText('Udgivelsesår').value).toBe('2020');
    expect(panel.queryByLabelText('Status')).toBeNull();
    expect(panel.queryByLabelText('Hylde')).toBeNull();
    // ASSUMPTION: Cover editing remains in the separate ADM-14 issue.
    expect(panel.queryByLabelText('Forside')).toBeNull();

    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: 'Rettet titel' } });
    fireEvent.submit(form);

    expect(await panel.findByRole('button', { name: 'Redigér Rettet titel' })).toBeTruthy();
    expect(panel.getByRole('status').textContent).toBe('Bogens oplysninger er gemt.');
    expect(
      JSON.parse(fetchApi.mock.calls.find(([, options]) => options?.method === 'PATCH')[1].body),
    ).toEqual({ title: 'Rettet titel' });
    expect(form.hidden).toBe(true);
    expect(panel.getByText('Udlånt')).toBeTruthy();
  });

  it('allows clearing optional metadata with null values', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    fireEvent.input(panel.getByLabelText('Udgivelsesår'), { target: { value: '' } });
    fireEvent.input(panel.getByLabelText('Beskrivelse'), { target: { value: '' } });
    fireEvent.submit(form);

    await panel.findByRole('status');
    const [, options] = fetchApi.mock.calls.find(([, options]) => options?.method === 'PATCH');
    expect(JSON.parse(options.body)).toEqual({ publicationYear: null, description: null });
  });

  it('cancels without sending changes and restores saved values on the next edit', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: 'Kladde' } });
    panel.getByRole('button', { name: 'Annuller' }).click();
    expect(form.hidden).toBe(true);
    expect(fetchApi.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
    panel.getByRole('button', { name: `Redigér ${book.title}` }).click();
    expect(panel.getByLabelText('Titel').value).toBe(book.title);
  });

  it('does not send an empty patch when no fields changed', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    fireEvent.submit(form);
    expect(panel.getByRole('status').textContent).toBe('Ingen ændringer at gemme.');
    expect(fetchApi.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
  });

  it('rejects a blank title before sending and keeps the editor open', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: '  ' } });
    fireEvent.submit(form);
    expect(panel.getByRole('alert').textContent).toMatch(/udfyld titel/i);
    expect(form.hidden).toBe(false);
    expect(fetchApi.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
  });

  it.each([400, 401, 403, 404, 500])('keeps unsaved input after HTTP %s', async (status) => {
    const fetchApi = api({ update: () => Response.json({ error: 'Rejected' }, { status }) });
    const { panel, form } = await openEditor(fetchApi);
    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: 'Kladde' } });
    fireEvent.submit(form);
    await panel.findByRole('alert');
    expect(form.hidden).toBe(false);
    expect(panel.getByLabelText('Titel').value).toBe('Kladde');
    expect(panel.getByRole('button', { name: 'Gem ændringer' }).disabled).toBe(false);
    expect(panel.getByRole('button', { name: `Redigér ${book.title}` })).toBeTruthy();
  });

  it('keeps unsaved input when the save request fails', async () => {
    const { panel, form } = await openEditor(
      api({ update: () => Promise.reject(new Error('Offline')) }),
    );
    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: 'Kladde' } });
    fireEvent.submit(form);
    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke gemme/i);
    expect(panel.getByLabelText('Titel').value).toBe('Kladde');
    expect(form.hidden).toBe(false);
  });
});
