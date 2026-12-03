import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

function sessionApi({ me, logout = new Response(null, { status: 204 }) }) {
  return vi.fn((url) => {
    if (url === '/api/auth/me') return Promise.resolve(me);
    if (url === '/api/auth/logout') return Promise.resolve(logout);
    return Promise.reject(new Error(`Unexpected request to ${url}`));
  });
}

async function openHeader(fetchSession) {
  const response = await request(app).get('/').expect(200);
  page = new JSDOM(response.text, { url: 'http://localhost/', runScripts: 'outside-only' });

  const navigateTo = vi.fn();
  page.window.fetch = fetchSession;
  page.window.navigateTo = navigateTo;

  const script = await request(app).get('/navigation.js').expect(200);
  page.window.eval(script.text);
  await new Promise(setImmediate);

  const header = within(within(page.window.document.body).getByRole('banner'));
  return { header, navigateTo };
}

function signedIn() {
  return Response.json({ id: 'member-id', name: 'Test Member', role: 'user' });
}

function signedOut() {
  return Response.json({ error: 'Authentication required' }, { status: 401 });
}

afterEach(() => page?.window.close());

describe('header session controls', () => {
  it('shows a Log ud button and no Log ind link when the member is logged in', async () => {
    const { header } = await openHeader(sessionApi({ me: signedIn() }));

    expect(await header.findByRole('button', { name: 'Log ud' })).toBeTruthy();
    expect(header.queryByRole('link', { name: 'Log ind' })).toBeNull();
  });

  it('shows a Log ind link to the login page and no Log ud button when logged out', async () => {
    const { header } = await openHeader(sessionApi({ me: signedOut() }));

    expect((await header.findByRole('link', { name: 'Log ind' })).getAttribute('href')).toBe(
      '/login',
    );
    expect(header.queryByRole('button', { name: 'Log ud' })).toBeNull();
  });

  it('shows neither control until the session is known', async () => {
    const { header } = await openHeader(vi.fn(() => new Promise(() => {})));

    expect(header.queryByRole('button', { name: 'Log ud' })).toBeNull();
    expect(header.queryByRole('link', { name: 'Log ind' })).toBeNull();
  });

  it('shows neither control when the session request fails', async () => {
    const { header } = await openHeader(
      vi.fn().mockRejectedValue(new Error('Network unavailable')),
    );

    expect(header.queryByRole('button', { name: 'Log ud' })).toBeNull();
    expect(header.queryByRole('link', { name: 'Log ind' })).toBeNull();
  });

  it('logs out through the API and goes back to the login page', async () => {
    const fetchSession = sessionApi({ me: signedIn() });
    const { header, navigateTo } = await openHeader(fetchSession);

    fireEvent.click(await header.findByRole('button', { name: 'Log ud' }));

    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/login'));
    expect(fetchSession).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  it('stays on the page when logout fails', async () => {
    const logout = Response.json({ error: 'Internal server error' }, { status: 500 });
    const fetchSession = sessionApi({ me: signedIn(), logout });
    const { header, navigateTo } = await openHeader(fetchSession);

    fireEvent.click(await header.findByRole('button', { name: 'Log ud' }));
    await vi.waitFor(() =>
      expect(fetchSession).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' }),
    );
    await new Promise(setImmediate);

    expect(navigateTo).not.toHaveBeenCalled();
    expect(header.getByRole('button', { name: 'Log ud' })).toBeTruthy();
  });
});
