import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const bookId = '65f0c0ffee0000000000abcd';
const recentLoanText = 'Nyligt udlånt – du kan pinge låneren fra 4. december';
const recentLoan = { canPing: false, pingAvailableFrom: '2026-12-03T23:30:00.000Z' };

function fullBook(overrides = {}) {
  return {
    id: bookId,
    title: 'Havet imellem os',
    author: 'Alma Beck',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    publicationYear: 2023,
    description: 'Da Liv vender hjem til sin barndomsø.',
    coverUrl: 'https://example.test/cover.jpg',
    status: 'on_loan',
    shelf: { code: 'A02', genre: 'Romaner' },
    ...overrides,
  };
}

function api({
  book = Response.json(fullBook()),
  me = Response.json({ role: 'user' }),
  loan = Response.json({ error: 'No loan answer in this test' }, { status: 500 }),
} = {}) {
  return vi.fn((url, options) => {
    if (url === `/api/books/${bookId}/loans` && options?.method === 'POST') {
      return loan instanceof Error ? Promise.reject(loan) : Promise.resolve(loan);
    }
    if (url === `/api/books/${bookId}`) return Promise.resolve(book);
    if (url === '/api/auth/me') return Promise.resolve(me);
    return Promise.reject(new Error(`Unexpected request to ${url}`));
  });
}

async function openBookPage(fetchApi, search = `?id=${bookId}`) {
  const response = await request(app).get('/book.html').expect(200);
  page = new JSDOM(response.text, {
    url: `http://localhost/book.html${search}`,
    runScripts: 'outside-only',
  });
  const script = page.window.document.querySelector('script[src="/book.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/book.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(text);

  return within(page.window.document.body);
}

afterEach(() => page?.window.close());

describe('book page', () => {
  it('asks the API for the book in the address', async () => {
    const fetchApi = api();
    await openBookPage(fetchApi);

    expect(fetchApi).toHaveBeenCalledWith(`/api/books/${bookId}`);
  });

  it('shows title, author with year, description, genre and type, and age group', async () => {
    const screen = await openBookPage(api());

    expect(await screen.findByRole('heading', { name: 'Havet imellem os' })).toBeTruthy();
    expect(screen.getByText('Alma Beck · 2023')).toBeTruthy();
    expect(screen.getByText('Da Liv vender hjem til sin barndomsø.')).toBeTruthy();
    expect(screen.getByText('Roman · Fiktion')).toBeTruthy();
    expect(screen.getByText('Voksne')).toBeTruthy();
    expect(page.window.document.querySelector('.book-details img').getAttribute('src')).toBe(
      'https://example.test/cover.jpg',
    );
  });

  it('writes nonfiction as Fakta next to the genre', async () => {
    const screen = await openBookPage(
      api({ book: Response.json(fullBook({ genre: 'Natur', type: 'nonfiction' })) }),
    );

    expect(await screen.findByText('Natur · Fakta')).toBeTruthy();
  });

  it('works without year, description, cover and shelf and shows none of them', async () => {
    const screen = await openBookPage(
      api({
        book: Response.json(
          fullBook({ publicationYear: null, description: null, coverUrl: null, shelf: null }),
        ),
      }),
    );

    expect(await screen.findByRole('heading', { name: 'Havet imellem os' })).toBeTruthy();
    expect(screen.getByText('Alma Beck')).toBeTruthy();
    expect(screen.getByText('Roman · Fiktion')).toBeTruthy();
    expect(screen.queryByText(/·\s*null|null|undefined/)).toBeNull();
    expect(screen.queryByText(/Hylde/)).toBeNull();
    expect(page.window.document.querySelector('.book-details img')).toBeNull();
    expect(page.window.document.querySelector('.book-description')).toBeNull();
  });

  it('shows the shelf as Hylde <kode> – <genre> for a loaned book', async () => {
    const screen = await openBookPage(api());

    expect(await screen.findByText('Udlånt lige nu')).toBeTruthy();
    expect(screen.getByText('Hylde A02 – Romaner')).toBeTruthy();
  });

  it('shows the ping date in Danish before ping becomes available', async () => {
    const screen = await openBookPage(api({ book: Response.json(fullBook(recentLoan)) }));

    expect(await screen.findByText(recentLoanText)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ping låneren' })).toBeNull();
  });

  it('shows the disabled Ping låneren button once the waiting period is over', async () => {
    const book = Response.json(fullBook({ ...recentLoan, canPing: true }));
    const screen = await openBookPage(api({ book }));

    const button = await screen.findByRole('button', { name: 'Ping låneren' });
    expect(button.disabled).toBe(true);
    expect(screen.queryByText(recentLoanText)).toBeNull();
  });

  it.each([
    ['available', 'Ledig'],
    ['needs_reshelving', 'Afventer hylde'],
    ['reported_missing', 'Ikke tilgængelig'],
  ])('shows the status %s as %s to a user', async (status, text) => {
    const screen = await openBookPage(api({ book: Response.json(fullBook({ status })) }));

    expect(await screen.findByText(text)).toBeTruthy();
  });

  it.each([
    ['needs_reshelving', 'reported_missing'],
    ['reported_missing', 'needs_reshelving'],
  ])('does not show the shelf of a %s book', async (status) => {
    const screen = await openBookPage(api({ book: Response.json(fullBook({ status })) }));
    await screen.findByRole('heading', { name: 'Havet imellem os' });

    expect(screen.queryByText(/Hylde A02/)).toBeNull();
  });

  it.each(['available', 'on_loan'])(
    'shows Ingen hyldeplads registreret for a %s book without a shelf',
    async (status) => {
      const screen = await openBookPage(
        api({ book: Response.json(fullBook({ status, shelf: null })) }),
      );

      expect(await screen.findByText('Ingen hyldeplads registreret')).toBeTruthy();
    },
  );

  it.each(['needs_reshelving', 'reported_missing'])(
    'does not show Ingen hyldeplads registreret for a %s book',
    async (status) => {
      const screen = await openBookPage(
        api({ book: Response.json(fullBook({ status, shelf: null })) }),
      );
      await screen.findByRole('heading', { name: 'Havet imellem os' });

      expect(screen.queryByText('Ingen hyldeplads registreret')).toBeNull();
    },
  );

  it.each(['volunteer', 'admin'])('shows a missing book as Eftersøges to a %s', async (role) => {
    const screen = await openBookPage(
      api({
        book: Response.json(fullBook({ status: 'reported_missing' })),
        me: Response.json({ role }),
      }),
    );

    expect(await screen.findByText('Eftersøges')).toBeTruthy();
  });

  it('shows a lost book as Væk', async () => {
    const screen = await openBookPage(
      api({
        book: Response.json(fullBook({ status: 'lost' })),
        me: Response.json({ role: 'admin' }),
      }),
    );

    expect(await screen.findByText('Væk')).toBeTruthy();
  });

  it('has a link back to the catalog', async () => {
    const screen = await openBookPage(api());

    expect(screen.getByRole('link', { name: /Tilbage til kataloget/ }).getAttribute('href')).toBe(
      '/',
    );
  });

  it('shows text from the book as text, not as HTML', async () => {
    const title = '<img src=x onerror="window.hacked = true">';
    const screen = await openBookPage(
      api({ book: Response.json(fullBook({ title, description: '<b>fed</b>' })) }),
    );

    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText('<b>fed</b>')).toBeTruthy();
    expect(page.window.document.querySelector('main b, main h2 img')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });
});

describe('borrowing from the book page', () => {
  const availableBook = () => Response.json(fullBook({ status: 'available' }));
  const loanCreated = () =>
    Response.json(
      {
        id: 'loan-id',
        bookId,
        loanedAt: '2026-12-04T10:00:00.000Z',
        returnedAt: null,
        active: true,
      },
      { status: 201 },
    );

  it('shows a Lån bogen button for an available book', async () => {
    const screen = await openBookPage(api({ book: availableBook() }));

    expect(await screen.findByRole('button', { name: 'Lån bogen' })).toBeTruthy();
  });

  it.each(['on_loan', 'needs_reshelving', 'reported_missing'])(
    'shows no Lån bogen button for a %s book',
    async (status) => {
      const screen = await openBookPage(api({ book: Response.json(fullBook({ status })) }));
      await screen.findByRole('heading', { name: 'Havet imellem os' });

      expect(screen.queryByRole('button', { name: 'Lån bogen' })).toBeNull();
    },
  );

  it('borrows the book and shows it as loaned', async () => {
    const fetchApi = api({ book: availableBook(), loan: loanCreated() });
    const screen = await openBookPage(fetchApi);

    fireEvent.click(await screen.findByRole('button', { name: 'Lån bogen' }));

    expect(await screen.findByText('Du har lånt bogen.')).toBeTruthy();
    expect(screen.getByText('Udlånt lige nu')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lån bogen' })).toBeNull();
    expect(fetchApi).toHaveBeenCalledWith(`/api/books/${bookId}/loans`, { method: 'POST' });
  });

  it('shows the ping date after refreshing the details of a newly borrowed book', async () => {
    const fetchApi = api({ book: Response.json(fullBook(recentLoan)), loan: loanCreated() });
    fetchApi.mockImplementationOnce(() => Promise.resolve(availableBook()));
    const screen = await openBookPage(fetchApi);
    fireEvent.click(await screen.findByRole('button', { name: 'Lån bogen' }));

    expect(await screen.findByText(recentLoanText)).toBeTruthy();
    expect(screen.getByText('Du har lånt bogen.')).toBeTruthy();
  });

  it('says the book is no longer available after a 409 and lets the member try again', async () => {
    const screen = await openBookPage(
      api({
        book: availableBook(),
        loan: Response.json({ error: 'Book is not available' }, { status: 409 }),
      }),
    );
    const button = await screen.findByRole('button', { name: 'Lån bogen' });

    fireEvent.click(button);

    const message = await screen.findByText('Bogen er ikke ledig længere.');
    expect(message.getAttribute('role')).toBe('alert');
    expect(button.disabled).toBe(false);
    expect(screen.getByText('Ledig')).toBeTruthy();
  });

  it.each([
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['a failed request', () => new Error('Network unavailable')],
  ])('shows a general error after %s', async (_case, answer) => {
    const screen = await openBookPage(api({ book: availableBook(), loan: answer() }));

    fireEvent.click(await screen.findByRole('button', { name: 'Lån bogen' }));

    const message = await screen.findByText('Kunne ikke låne bogen. Prøv igen senere.');
    expect(message.getAttribute('role')).toBe('alert');
  });
});

describe('book page errors', () => {
  async function waitForVisible(screen, text) {
    const message = screen.getByText(text);
    await vi.waitFor(() => expect(message.hidden).toBe(false));
    return message;
  }

  it('says that the book does not exist after a 404', async () => {
    const screen = await openBookPage(
      api({ book: Response.json({ error: 'Book not found' }, { status: 404 }) }),
    );

    await waitForVisible(screen, 'Bogen findes ikke.');
    expect(screen.queryByRole('heading', { name: 'Havet imellem os' })).toBeNull();
  });

  it('says that the book does not exist when the address has no id', async () => {
    const fetchApi = api();
    const screen = await openBookPage(fetchApi, '');

    await waitForVisible(screen, 'Bogen findes ikke.');
    expect(fetchApi).not.toHaveBeenCalledWith(expect.stringContaining('/api/books'));
  });

  it.each([
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['a 400 answer', () => Response.json({ error: 'Invalid book id' }, { status: 400 })],
  ])('shows that the book could not be fetched after %s', async (_case, answer) => {
    const screen = await openBookPage(api({ book: answer() }));

    const message = await waitForVisible(screen, 'Kunne ikke hente bogen. Prøv igen senere.');
    expect(message.getAttribute('role')).toBe('alert');
  });

  it('shows that the book could not be fetched when the request fails', async () => {
    const fetchApi = vi.fn((url) =>
      url.startsWith('/api/books')
        ? Promise.reject(new Error('Network unavailable'))
        : Promise.resolve(Response.json({ role: 'user' })),
    );
    const screen = await openBookPage(fetchApi);

    await waitForVisible(screen, 'Kunne ikke hente bogen. Prøv igen senere.');
  });
});
