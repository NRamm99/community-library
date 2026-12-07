import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

async function openCatalog(booksAnswer) {
  const response = await request(app).get('/').expect(200);
  page = new JSDOM(response.text, { url: 'http://localhost/', runScripts: 'outside-only' });
  page.window.fetch = vi.fn((url) =>
    url === '/api/books'
      ? Promise.resolve(booksAnswer)
      : Promise.resolve(Response.json({ error: 'Authentication required' }, { status: 401 })),
  );
  const { text } = await request(app).get('/catalog.js').expect(200);
  page.window.eval(text);
  return within(page.window.document.body);
}

afterEach(() => page?.window.close());

describe('catalog when the visitor is not logged in', () => {
  it('asks the visitor to log in and links to the login page after a 401 answer', async () => {
    const screen = await openCatalog(
      Response.json({ error: 'Authentication required' }, { status: 401 }),
    );

    const message = await screen.findByText(/log ind for at se kataloget/i);
    await vi.waitFor(() => expect(message.closest('[role="alert"]').hidden).toBe(false));
    expect(
      within(message.closest('[role="alert"]'))
        .getByRole('link', { name: 'Log ind' })
        .getAttribute('href'),
    ).toBe('/login');
    expect(screen.getByText(/kunne ikke hente kataloget/i).closest('p').hidden).toBe(true);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('keeps the login message hidden when the catalog fails for another reason', async () => {
    const screen = await openCatalog(
      Response.json({ error: 'Internal server error' }, { status: 500 }),
    );

    const error = screen.getByText(/kunne ikke hente kataloget/i).closest('p');
    await vi.waitFor(() => expect(error.hidden).toBe(false));
    expect(screen.getByText(/log ind for at se kataloget/i).closest('p').hidden).toBe(true);
  });
});
