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
  coverUrl: 'https://example.test/old.jpg',
  status: 'available',
  shelf: { code: 'A01', genre: 'Romaner' },
};

function api(current = book) {
  return vi.fn(async (url, options) => {
    if (url === '/api/admin/users') return Response.json([]);
    if (url === '/api/admin/books' && !options) return Response.json([current]);
    if (url === `/api/admin/books/${book.id}` && options?.method === 'PATCH') {
      return Response.json({ ...current, ...JSON.parse(options.body) });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openEditor(fetchApi) {
  page = new JSDOM(administrationView, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = fetchApi;
  for (const path of ['/administration.js', '/admin-books.js']) {
    const { text } = await request(app).get(path).expect(200);
    page.window.eval(text);
  }
  const screen = within(page.window.document.body);
  screen.getByRole('button', { name: 'Bogsamling', exact: true }).click();
  const panel = within(screen.getByRole('region', { name: 'Bogsamling' }));
  (await panel.findByRole('button', { name: `Redigér ${book.title}` })).click();
  return { panel, form: panel.getByRole('form', { name: 'Redigér bog' }) };
}

function sentChanges(fetchApi) {
  const call = fetchApi.mock.calls.find(([, options]) => options?.method === 'PATCH');
  return call ? JSON.parse(call[1].body) : null;
}

afterEach(() => page?.window.close());

describe('admin book cover field', () => {
  it('shows the current cover address and sends only a changed cover', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);
    expect(panel.getByLabelText('Forside-URL').value).toBe(book.coverUrl);

    fireEvent.input(panel.getByLabelText('Forside-URL'), {
      target: { value: ' https://example.test/new.jpg ' },
    });
    fireEvent.submit(form);

    expect((await panel.findByRole('status')).textContent).toBe('Bogens oplysninger er gemt.');
    expect(sentChanges(fetchApi)).toEqual({ coverUrl: 'https://example.test/new.jpg' });
  });

  it('rejects an address that is not https before sending anything', async () => {
    const fetchApi = api();
    const { panel, form } = await openEditor(fetchApi);

    fireEvent.input(panel.getByLabelText('Forside-URL'), {
      target: { value: 'http://example.test/new.jpg' },
    });
    fireEvent.submit(form);

    expect((await panel.findByRole('alert')).textContent).toMatch(/https/i);
    expect(sentChanges(fetchApi)).toBeNull();
    expect(form.hidden).toBe(false);
  });

  it('does not send the cover when a book without a cover keeps the field empty', async () => {
    const fetchApi = api({ ...book, coverUrl: null });
    const { panel, form } = await openEditor(fetchApi);
    expect(panel.getByLabelText('Forside-URL').value).toBe('');

    fireEvent.input(panel.getByLabelText('Titel'), { target: { value: 'Ny titel' } });
    fireEvent.submit(form);

    await panel.findByRole('status');
    expect(sentChanges(fetchApi)).toEqual({ title: 'Ny titel' });
  });
});
