import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

async function openPage(path = '/') {
  const response = await request(app).get(path).expect(200);
  page = new JSDOM(response.text, {
    url: new URL(path, 'http://localhost/').href,
    runScripts: 'outside-only',
  });
  return within(page.window.document.body);
}

async function startNavigation(fetchSession) {
  const script = page.window.document.querySelector('script[src="/navigation.js"]');
  expect(script?.defer).toBe(true);
  const response = await request(app).get(script.getAttribute('src')).expect(200);
  page.window.fetch = fetchSession;
  page.window.eval(response.text);

  expect(fetchSession).toHaveBeenCalledWith('/api/auth/me');
  // Let the script finish handling the response if the request has settled.
  await new Promise(setImmediate);
}

function profileResponse(role) {
  return Response.json({ id: 'member-id', name: 'Test Member', role });
}

function expectStaffLinksHidden(screen) {
  expect(screen.queryByRole('link', { name: 'Frivillig' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Administration' })).toBeNull();
}

afterEach(() => page?.window.close());

describe('shared navigation', () => {
  it('shows the logo, catalog search and member links in the header', async () => {
    const screen = await openPage();
    const header = within(screen.getByRole('banner'));
    const home = header.getByRole('link', { name: 'Bogreolen' });
    const search = header.getByRole('search', { name: 'Søg i kataloget' });
    const input = within(search).getByRole('searchbox');

    expect(home.getAttribute('href')).toBe('/');
    expect(search.getAttribute('action')).toBe('/');
    expect(search.getAttribute('method')?.toLowerCase()).toBe('get');
    expect(input.getAttribute('name')).toBe('q');
    expect(input.getAttribute('placeholder')).toBe('Søg efter titel, forfatter eller emne');
    expect(header.getByRole('link', { name: 'Donér en bog' })).toBeTruthy();
    expect(header.getByRole('link', { name: 'Mine lån' })).toBeTruthy();
  });

  it('shows all five catalog categories and selects Alle bøger by default', async () => {
    const screen = await openPage();
    const categories = within(screen.getByRole('navigation', { name: 'Bogkategorier' }));

    expect(categories.getAllByRole('link').map((link) => link.textContent.trim())).toEqual([
      'Alle bøger',
      'Skønlitteratur',
      'Faglitteratur',
      'Børnebøger',
      'Ungdomsbøger',
    ]);
    expect(categories.getByRole('link', { name: 'Alle bøger' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('uses the catalog URL to show the selected category and restore the search term', async () => {
    const screen = await openPage('/?bookType=fiction&q=skov');
    await startNavigation(vi.fn().mockResolvedValue(profileResponse('user')));
    const fiction = screen.getByRole('link', { name: 'Skønlitteratur' });

    expect(fiction.getAttribute('href')).toBe('/?bookType=fiction');
    expect(fiction.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Alle bøger' }).hasAttribute('aria-current')).toBe(
      false,
    );
    expect(screen.getByRole('searchbox').value).toBe('skov');
  });

  it('hides staff links until the session role is known', async () => {
    const screen = await openPage();
    const fetchSession = vi.fn(() => new Promise(() => {}));
    await startNavigation(fetchSession);

    expectStaffLinksHidden(screen);
  });

  it.each(['user', 'unknown'])('hides staff links for a session with role %s', async (role) => {
    const screen = await openPage();
    await startNavigation(vi.fn().mockResolvedValue(profileResponse(role)));

    expectStaffLinksHidden(screen);
  });

  it('shows Frivillig for volunteers', async () => {
    const screen = await openPage();
    await startNavigation(vi.fn().mockResolvedValue(profileResponse('volunteer')));

    expect(await screen.findByRole('link', { name: 'Frivillig' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Administration' })).toBeNull();
  });

  it('shows both staff links for admins', async () => {
    const screen = await openPage();
    await startNavigation(vi.fn().mockResolvedValue(profileResponse('admin')));

    expect(await screen.findByRole('link', { name: 'Frivillig' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Administration' })).toBeTruthy();
  });

  it('hides staff links when the session is missing', async () => {
    const screen = await openPage();
    await startNavigation(
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: 'Authentication required' }, { status: 401 })),
    );

    expectStaffLinksHidden(screen);
  });

  it('hides staff links when the session request fails', async () => {
    const screen = await openPage();
    await startNavigation(vi.fn().mockRejectedValue(new Error('Network unavailable')));

    expectStaffLinksHidden(screen);
  });
});
