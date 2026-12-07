import { readFileSync } from 'node:fs';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const administrationView = readFileSync(
  new URL('../../src/views/administration.html', import.meta.url),
  'utf8',
);
let page;

async function openAdministration(role = 'admin') {
  page = new JSDOM(administrationView, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  const script = page.window.document.querySelector('script[src="/navigation.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/navigation.js').expect(200);
  page.window.fetch = vi.fn(async () =>
    Response.json({ id: 'member-id', name: 'Test Member', role }),
  );
  page.window.eval(text);
  // Let the script finish handling the session response.
  await new Promise(setImmediate);
  return within(page.window.document.body);
}

afterEach(() => page?.window.close());

describe('navigation on the administration page', () => {
  it('lets an admin go back to the catalog through the logo and category links', async () => {
    const screen = await openAdministration();
    const header = within(screen.getByRole('banner'));

    expect(header.getByRole('link', { name: 'Bogreolen' }).getAttribute('href')).toBe('/');
    const categories = within(screen.getByRole('navigation', { name: 'Bogkategorier' }));
    expect(categories.getByRole('link', { name: 'Alle bøger' }).getAttribute('href')).toBe('/');
    expect(header.getByRole('link', { name: 'Donér en bog' })).toBeTruthy();
    expect(header.getByRole('link', { name: 'Mine lån' })).toBeTruthy();
  });

  it('shows the catalog search in the header', async () => {
    const screen = await openAdministration();
    const search = screen.getByRole('search', { name: 'Søg i kataloget' });

    expect(search.getAttribute('action')).toBe('/');
    expect(within(search).getByRole('searchbox').getAttribute('name')).toBe('q');
  });

  it('gives an admin a link to the volunteer tasks and marks Administration as current', async () => {
    const screen = await openAdministration();
    const staff = within(screen.getByRole('navigation', { name: 'Frivillig og administration' }));

    expect(staff.getByRole('link', { name: 'Frivillig' }).getAttribute('href')).toBe('/frivillig');
    expect(staff.getByRole('link', { name: 'Frivillig' }).getAttribute('aria-current')).toBeNull();
    const administration = staff.getByRole('link', { name: 'Administration' });
    expect(administration.getAttribute('href')).toBe('/api/admin/administration');
    expect(administration.getAttribute('aria-current')).toBe('page');
  });

  it('shows the logout button to the signed-in admin', async () => {
    const screen = await openAdministration();

    expect(screen.getByRole('button', { name: 'Log ud' }).hidden).toBe(false);
  });

  it('keeps the administration heading and tabs below the header', async () => {
    const screen = await openAdministration();

    expect(screen.getByRole('heading', { level: 1, name: 'Administration' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Administrationsfaner' })).toBeTruthy();
  });
});
