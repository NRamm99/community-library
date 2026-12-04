import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const apiError = 'Invalid email or password';
let page;

async function openLoginPage(fetchLogin) {
  const response = await request(app).get('/login').expect(200);
  page = new JSDOM(response.text, { url: 'http://localhost/login', runScripts: 'outside-only' });

  const navigateTo = vi.fn();
  page.window.fetch = fetchLogin;
  page.window.navigateTo = navigateTo;

  const script = page.window.document.querySelector('script[src="/login.js"]');
  expect(script?.defer).toBe(true);
  const scriptResponse = await request(app).get(script.getAttribute('src')).expect(200);
  page.window.eval(scriptResponse.text);

  return { screen: within(page.window.document.body), navigateTo };
}

function fillIn(screen, { email = '', password = '' }) {
  screen.getByLabelText('E-mail').value = email;
  screen.getByLabelText('Password').value = password;
}

function submit(screen) {
  fireEvent.click(screen.getByRole('button', { name: 'Log ind' }));
}

function profileResponse() {
  return Response.json({ id: 'member-id', name: 'Test Member', role: 'user' });
}

function rejectedLogin() {
  return Response.json({ error: apiError }, { status: 401 });
}

async function settle() {
  await new Promise(setImmediate);
}

afterEach(() => page?.window.close());

describe('login page', () => {
  it('shows the login form with a link to Glemt password', async () => {
    const { screen } = await openLoginPage(vi.fn());

    expect(screen.getByRole('heading', { name: 'Log ind' })).toBeTruthy();
    expect(screen.getByLabelText('E-mail').getAttribute('type')).toBe('email');
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('password');
    expect(screen.getByRole('button', { name: 'Log ind' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Glemt password' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
  });

  it('sends the credentials to the login API and goes to the catalog on success', async () => {
    const fetchLogin = vi.fn().mockResolvedValue(profileResponse());
    const { screen, navigateTo } = await openLoginPage(fetchLogin);

    fillIn(screen, { email: 'member@example.com', password: 'a-password' });
    submit(screen);

    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/'));
    const [url, options] = fetchLogin.mock.calls[0];
    expect(url).toBe('/api/auth/login');
    expect(options.method).toBe('POST');
    expect(options.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(options.body)).toEqual({
      email: 'member@example.com',
      password: 'a-password',
    });
  });

  it('shows the error message from the API and stays on the page when login fails', async () => {
    const { screen, navigateTo } = await openLoginPage(vi.fn().mockResolvedValue(rejectedLogin()));

    fillIn(screen, { email: 'member@example.com', password: 'wrong-password' });
    submit(screen);

    expect((await screen.findByRole('alert')).textContent).toBe(apiError);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it.each(['unknown@example.com', 'member@example.com'])(
    'shows only the API message for %s so it does not reveal whether the e-mail exists',
    async (email) => {
      const { screen } = await openLoginPage(vi.fn().mockResolvedValue(rejectedLogin()));

      fillIn(screen, { email, password: 'some-password' });
      submit(screen);

      expect((await screen.findByRole('alert')).textContent).toBe(apiError);
    },
  );

  it.each([
    ['both fields are empty', { email: '', password: '' }, ['e-mail', 'password']],
    ['the e-mail is missing', { email: '', password: 'a-password' }, ['e-mail']],
    ['the e-mail is only spaces', { email: '   ', password: 'a-password' }, ['e-mail']],
    ['the password is missing', { email: 'member@example.com', password: '' }, ['password']],
  ])('names the missing fields without calling the API when %s', async (_case, values, missing) => {
    const fetchLogin = vi.fn();
    const { screen, navigateTo } = await openLoginPage(fetchLogin);

    fillIn(screen, values);
    submit(screen);

    const alert = (await screen.findByRole('alert')).textContent.toLowerCase();
    for (const field of ['e-mail', 'password']) {
      expect(alert.includes(field)).toBe(missing.includes(field));
    }
    expect(fetchLogin).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('shows a general error and stays on the page when the request fails', async () => {
    const { screen, navigateTo } = await openLoginPage(
      vi.fn().mockRejectedValue(new Error('Network unavailable')),
    );

    fillIn(screen, { email: 'member@example.com', password: 'a-password' });
    submit(screen);

    expect((await screen.findByRole('alert')).textContent).toMatch(/prøv igen/i);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('clears an earlier error when the next login succeeds', async () => {
    const fetchLogin = vi
      .fn()
      .mockResolvedValueOnce(rejectedLogin())
      .mockResolvedValueOnce(profileResponse());
    const { screen, navigateTo } = await openLoginPage(fetchLogin);

    fillIn(screen, { email: 'member@example.com', password: 'wrong-password' });
    submit(screen);
    await screen.findByRole('alert');
    submit(screen);

    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledWith('/'));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
