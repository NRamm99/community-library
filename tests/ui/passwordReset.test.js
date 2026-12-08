import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const token = 'a'.repeat(43);
const resetUrl = `/reset-password#token=${token}`;
const confirmation = 'Hvis e-mailadressen er registreret, er der sendt et nulstillingslink.';
let page;

async function openPage(path, fetch = vi.fn()) {
  const response = await request(app).get(path.split('#')[0]).expect(200);
  page = new JSDOM(response.text, { url: `http://localhost${path}`, runScripts: 'outside-only' });
  page.window.fetch = fetch;
  const script = page.window.document.querySelector('script[defer][src]');
  const scriptResponse = await request(app).get(script.getAttribute('src')).expect(200);
  page.window.eval(scriptResponse.text);
  return within(page.window.document.body);
}

function expectJsonRequest(fetch, url, body) {
  const [path, options] = fetch.mock.calls[0];
  expect(path).toBe(url);
  expect(options.method).toBe('POST');
  expect(options.headers['Content-Type']).toBe('application/json');
  expect(JSON.parse(options.body)).toEqual(body);
}

function submitReset(screen, password, confirmation = password) {
  screen.getByLabelText('Nyt password').value = password;
  screen.getByLabelText('Gentag password').value = confirmation;
  fireEvent.click(screen.getByRole('button', { name: 'Gem nyt password' }));
}

afterEach(() => page?.window.close());

describe('forgot password page', () => {
  it('serves the form linked from the login page', async () => {
    const login = await request(app).get('/login').expect(200);
    const { window } = new JSDOM(login.text);
    const link = within(window.document.body).getByRole('link', { name: 'Glemt password' });
    const path = link.getAttribute('href');
    window.close();

    const screen = await openPage(path);
    expect(screen.getByRole('heading', { name: 'Glemt password' })).toBeTruthy();
    expect(screen.getByLabelText('E-mail').type).toBe('email');
    expect(screen.getByRole('link', { name: 'Tilbage til login' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it.each(['known@example.test', 'unknown@example.test'])(
    'shows the same confirmation after requesting a link for %s',
    async (email) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(
          Response.json({ message: 'If the email address exists, a reset link has been sent.' }),
        );
      const screen = await openPage('/forgot-password', fetch);
      screen.getByLabelText('E-mail').value = email;
      fireEvent.click(screen.getByRole('button', { name: 'Send nulstillingslink' }));

      expect(await screen.findByText(confirmation)).toBeTruthy();
      expectJsonRequest(fetch, '/api/auth/forgot-password', { email });
    },
  );

  it.each(['', 'invalid'])('rejects invalid e-mail input (%j) before sending', async (email) => {
    const fetch = vi.fn();
    const screen = await openPage('/forgot-password', fetch);
    screen.getByLabelText('E-mail').value = email;
    fireEvent.click(screen.getByRole('button', { name: 'Send nulstillingslink' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/gyldig e-mail/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows a retry message and enables the button again after a network error', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('Network unavailable'));
    const screen = await openPage('/forgot-password', fetch);
    screen.getByLabelText('E-mail').value = 'member@example.test';
    const button = screen.getByRole('button', { name: 'Send nulstillingslink' });
    fireEvent.click(button);

    expect((await screen.findByRole('alert')).textContent).toMatch(/prøv igen/i);
    expect(button.disabled).toBe(false);
  });
});

describe('reset password page', () => {
  it('submits the token and new password, then offers a return to login', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ message: 'Password has been reset.' }));
    const screen = await openPage(resetUrl, fetch);
    const newPassword = 'a new password';
    submitReset(screen, newPassword);

    expect(await screen.findByText('Dit password er blevet ændret.')).toBeTruthy();
    expectJsonRequest(fetch, '/api/auth/reset-password', { token, newPassword });
    expect(screen.getByRole('link', { name: 'Tilbage til login' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it.each([
    ['is too short', 'short', 'short', /8 og 128 tegn/],
    ['does not match', 'first password', 'second password', /matcher ikke/],
  ])('does not send a password that %s', async (_case, password, confirmation, message) => {
    const fetch = vi.fn();
    const screen = await openPage(resetUrl, fetch);
    submitReset(screen, password, confirmation);

    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('offers a new link when the token is missing', async () => {
    const fetch = vi.fn();
    const screen = await openPage('/reset-password', fetch);

    expect(screen.getByRole('alert').textContent).toMatch(/ugyldigt eller udløbet/);
    expect(screen.queryByRole('button', { name: 'Gem nyt password' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Bed om et nyt link' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('offers a new link when the API rejects an expired token', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ error: 'Invalid or expired reset token' }, { status: 400 }),
      );
    const screen = await openPage(resetUrl, fetch);
    submitReset(screen, 'a new password');

    expect((await screen.findByRole('alert')).textContent).toMatch(/ugyldigt eller udløbet/);
    expect(screen.getByRole('link', { name: 'Bed om et nyt link' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
  });
});
