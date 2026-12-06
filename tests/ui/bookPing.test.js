import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const bookId = '65f0c0ffee0000000000abcd';
const guidance = 'Giv låneren anonymt besked om, at du gerne vil læse bogen.';
const confirmation = 'Dit anonyme ping er sendt.';

function book(overrides = {}) {
  return {
    id: bookId,
    title: 'Havet imellem os',
    author: 'Alma Beck',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    publicationYear: 2023,
    description: 'En roman.',
    coverUrl: null,
    shelf: { code: 'A02', genre: 'Romaner' },
    status: 'on_loan',
    canPing: true,
    pingAvailableFrom: '2026-11-01T10:00:00.000Z',
    ...overrides,
  };
}

function api({
  details = book(),
  ping = () => Response.json({ id: 'ping-id' }, { status: 201 }),
} = {}) {
  return vi.fn(async (url, options) => {
    if (url === `/api/books/${bookId}`) return Response.json(details);
    if (url === '/api/auth/me') return Response.json({ role: 'user' });
    if (url === `/api/books/${bookId}/pings` && options?.method === 'POST') return ping();
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openPage(fetchApi = api()) {
  const { text } = await request(app).get('/book.html').expect(200);
  page = new JSDOM(text, {
    url: `http://localhost/book.html?id=${bookId}`,
    runScripts: 'outside-only',
  });
  const script = await request(app).get('/book.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(script.text);
  const screen = within(page.window.document.body);
  await screen.findByRole('heading', { name: 'Havet imellem os' });
  return screen;
}

afterEach(() => page?.window.close());

describe('anonymous ping on the book page', () => {
  it('shows the mockup guidance and an active Ping låneren button for an eligible loan', async () => {
    const screen = await openPage();

    expect(screen.getByText(guidance)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ping låneren' }).disabled).toBe(false);
  });

  it.each([201, 200])(
    'confirms a successful HTTP %s ping without displaying response data',
    async (status) => {
      const fetchApi = api({
        ping: () =>
          Response.json(
            { id: 'ping-id', createdAt: '2026-12-05T00:00:00.000Z', borrower: 'Private borrower' },
            { status },
          ),
      });
      const screen = await openPage(fetchApi);
      const button = screen.getByRole('button', { name: 'Ping låneren' });

      fireEvent.click(button);

      const message = await screen.findByText(confirmation);
      expect(message.getAttribute('role')).toBe('status');
      expect(message.getAttribute('aria-live')).toBe('polite');
      expect(button.disabled).toBe(true);
      expect(fetchApi).toHaveBeenCalledWith(`/api/books/${bookId}/pings`, { method: 'POST' });
      expect(screen.queryByText('Private borrower')).toBeNull();
      expect(screen.queryByText('ping-id')).toBeNull();
      expect(screen.getByText('Udlånt lige nu')).toBeTruthy();
    },
  );

  it('sends one request while pending and keeps the button disabled after success', async () => {
    let finish;
    const fetchApi = api({
      ping: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const screen = await openPage(fetchApi);
    const button = screen.getByRole('button', { name: 'Ping låneren' });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(fetchApi.mock.calls.filter(([url]) => url.endsWith('/pings'))).toHaveLength(1);
    finish(Response.json({ id: 'ping-id' }, { status: 201 }));
    await screen.findByText(confirmation);
    fireEvent.click(button);
    expect(fetchApi.mock.calls.filter(([url]) => url.endsWith('/pings'))).toHaveLength(1);
    expect(button.getAttribute('aria-busy')).toBe('false');
  });

  it.each([
    [401, 'Log ind igen for at sende et anonymt ping.'],
    [409, 'Kan ikke sende et ping til denne bog lige nu.'],
    [404, 'Kunne ikke sende dit ping. Prøv igen senere.'],
    [500, 'Kunne ikke sende dit ping. Prøv igen senere.'],
  ])('shows a safe localized error after HTTP %s and permits retry', async (status, errorText) => {
    const ping = vi
      .fn()
      .mockImplementationOnce(() => Response.json({ error: 'Private borrower' }, { status }))
      .mockImplementationOnce(() => Response.json({ id: 'ping-id' }, { status: 201 }));
    const screen = await openPage(api({ ping }));
    const button = screen.getByRole('button', { name: 'Ping låneren' });

    fireEvent.click(button);

    const message = await screen.findByText(errorText);
    expect(message.getAttribute('role')).toBe('alert');
    expect(button.disabled).toBe(false);
    expect(screen.queryByText('Private borrower')).toBeNull();
    expect(screen.queryByText(confirmation)).toBeNull();
    fireEvent.click(button);
    await screen.findByText(confirmation);
    expect(message.hidden).toBe(true);
    expect(button.disabled).toBe(true);
  });

  it('allows retry after a network failure without exposing the exception', async () => {
    const screen = await openPage(
      api({ ping: () => Promise.reject(new Error('Private borrower')) }),
    );
    const button = screen.getByRole('button', { name: 'Ping låneren' });

    fireEvent.click(button);

    expect(await screen.findByText('Kunne ikke sende dit ping. Prøv igen senere.')).toBeTruthy();
    expect(button.disabled).toBe(false);
    expect(screen.queryByText('Private borrower')).toBeNull();
  });

  it('preserves the recent-loan message and sends nothing before eligibility', async () => {
    const fetchApi = api({
      details: book({ canPing: false, pingAvailableFrom: '2026-12-03T23:30:00.000Z' }),
    });
    const screen = await openPage(fetchApi);

    expect(screen.getByText('Nyligt udlånt – du kan pinge låneren fra 4. december')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ping låneren' })).toBeNull();
    expect(fetchApi.mock.calls.some(([url]) => url.endsWith('/pings'))).toBe(false);
  });

  it.each(['available', 'needs_reshelving', 'reported_missing', 'lost'])(
    'does not offer ping when the book status is %s',
    async (status) => {
      const screen = await openPage(api({ details: book({ status }) }));

      expect(screen.queryByRole('button', { name: 'Ping låneren' })).toBeNull();
      expect(screen.queryByText(guidance)).toBeNull();
    },
  );
});
