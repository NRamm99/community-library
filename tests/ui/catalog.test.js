import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

function api({ books, me }) {
  return vi.fn((url) => {
    if (url === '/api/books') return Promise.resolve(books);
    if (url === '/api/auth/me')
      return me instanceof Error ? Promise.reject(me) : Promise.resolve(me);
    return Promise.reject(new Error(`Unexpected request to ${url}`));
  });
}

async function openCatalog(fetchApi) {
  const response = await request(app).get('/').expect(200);
  page = new JSDOM(response.text, { url: 'http://localhost/', runScripts: 'outside-only' });
  const script = page.window.document.querySelector('script[src="/catalog.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/catalog.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(text);

  expect(fetchApi).toHaveBeenCalledWith('/api/books');
  return within(page.window.document.body);
}

function booksResponse(books) {
  return Response.json(books);
}

function meResponse(role) {
  return Response.json({ id: 'member-id', name: 'Test Member', role });
}

function book(title, status, extra = {}) {
  return {
    id: `${title}-id`,
    title,
    author: `${title} Author`,
    coverUrl: null,
    status,
    shelf: null,
    ...extra,
  };
}

async function statusOf(screen, title) {
  const heading = await screen.findByRole('heading', { name: title });
  return heading.closest('li').querySelector('.book-status').textContent;
}

async function shelfOf(screen, title) {
  const heading = await screen.findByRole('heading', { name: title });
  return heading.closest('li').querySelector('.book-shelf')?.textContent ?? null;
}

afterEach(() => page?.window.close());

describe('catalog status', () => {
  it('shows a missing book as Ikke tilgængelig to a user', async () => {
    const screen = await openCatalog(
      api({ books: booksResponse([book('Lost?', 'reported_missing')]), me: meResponse('user') }),
    );

    expect(await statusOf(screen, 'Lost?')).toBe('Ikke tilgængelig');
  });

  it.each(['volunteer', 'admin'])('shows a missing book as Eftersøges to a %s', async (role) => {
    const screen = await openCatalog(
      api({ books: booksResponse([book('Lost?', 'reported_missing')]), me: meResponse(role) }),
    );

    expect(await statusOf(screen, 'Lost?')).toBe('Eftersøges');
  });

  it.each([
    ['user', Response.json({ error: 'Authentication required' }, { status: 401 })],
    ['an unknown role', meResponse('unknown')],
    ['a failed request', new Error('Network unavailable')],
  ])('treats %s like a user when the role is not known', async (_case, me) => {
    const screen = await openCatalog(
      api({ books: booksResponse([book('Lost?', 'reported_missing')]), me }),
    );

    expect(await statusOf(screen, 'Lost?')).toBe('Ikke tilgængelig');
  });

  it.each(['user', 'volunteer', 'admin'])(
    'shows Ledig, Udlånt and Afventer hylde the same way to a %s',
    async (role) => {
      const screen = await openCatalog(
        api({
          books: booksResponse([
            book('One', 'available'),
            book('Two', 'on_loan'),
            book('Three', 'needs_reshelving'),
          ]),
          me: meResponse(role),
        }),
      );

      expect(await statusOf(screen, 'One')).toBe('Ledig');
      expect(await statusOf(screen, 'Two')).toBe('Udlånt');
      expect(await statusOf(screen, 'Three')).toBe('Afventer hylde');
    },
  );

  it('shows the shelf as Hylde <kode> – <genre> for available and loaned books', async () => {
    const shelf = { code: 'B01', genre: 'Natur og fagbøger' };
    const screen = await openCatalog(
      api({
        books: booksResponse([
          book('On the shelf', 'available', { shelf }),
          book('Borrowed', 'on_loan', { shelf }),
        ]),
        me: meResponse('user'),
      }),
    );

    expect(await statusOf(screen, 'On the shelf')).toBe('Ledig');
    expect(await shelfOf(screen, 'On the shelf')).toBe('Hylde B01 – Natur og fagbøger');
    expect(await statusOf(screen, 'Borrowed')).toBe('Udlånt');
    expect(await shelfOf(screen, 'Borrowed')).toBe('Hylde B01 – Natur og fagbøger');
  });

  it('shows Ingen hyldeplads registreret for an available book without a shelf', async () => {
    const screen = await openCatalog(
      api({ books: booksResponse([book('No shelf', 'available')]), me: meResponse('user') }),
    );

    expect(await shelfOf(screen, 'No shelf')).toBe('Ingen hyldeplads registreret');
  });

  it('does not show a shelf for needs_reshelving and reported_missing books', async () => {
    const shelf = { code: 'B01', genre: 'Natur og fagbøger' };
    const screen = await openCatalog(
      api({
        books: booksResponse([
          book('Reshelving', 'needs_reshelving', { shelf }),
          book('Missing', 'reported_missing', { shelf }),
        ]),
        me: meResponse('user'),
      }),
    );

    expect(await shelfOf(screen, 'Reshelving')).toBeNull();
    expect(await shelfOf(screen, 'Missing')).toBeNull();
  });

  it('shows only the available books as ready to borrow', async () => {
    const screen = await openCatalog(
      api({
        books: booksResponse([
          book('One', 'available'),
          book('Two', 'on_loan'),
          book('Three', 'needs_reshelving'),
          book('Four', 'reported_missing'),
        ]),
        me: meResponse('user'),
      }),
    );

    await screen.findByRole('heading', { name: 'One' });
    expect(within(screen.getByRole('list')).getAllByText(/Ledig/)).toHaveLength(1);
  });
});

describe('catalog list', () => {
  it('shows the title, author and cover of every book', async () => {
    const screen = await openCatalog(
      api({
        books: booksResponse([
          book('With cover', 'available', { coverUrl: 'https://example.test/cover.jpg' }),
          book('Without cover', 'on_loan'),
        ]),
        me: meResponse('user'),
      }),
    );

    const withCover = (await screen.findByRole('heading', { name: 'With cover' })).closest('li');
    const withoutCover = screen.getByRole('heading', { name: 'Without cover' }).closest('li');
    expect(within(withCover).getByText('With cover Author')).toBeTruthy();
    expect(withCover.querySelector('img').getAttribute('src')).toBe(
      'https://example.test/cover.jpg',
    );
    expect(withoutCover.querySelector('img')).toBeNull();
  });

  it('links the title of every book to its book page', async () => {
    const screen = await openCatalog(
      api({
        books: booksResponse([book('Havet', 'available', { id: '65f0c0ffee0000000000abcd' })]),
        me: meResponse('user'),
      }),
    );

    const link = within(await screen.findByRole('heading', { name: 'Havet' })).getByRole('link');

    expect(link.getAttribute('href')).toBe('/book.html?id=65f0c0ffee0000000000abcd');
  });

  it('shows titles and authors as text, not as HTML', async () => {
    const title = '<img src=x onerror="window.hacked = true">';
    const screen = await openCatalog(
      api({
        books: booksResponse([book(title, 'available', { author: '<b>Author</b>' })]),
        me: meResponse('user'),
      }),
    );

    const card = (await screen.findByRole('heading', { name: title })).closest('li');
    expect(within(card).getByText('<b>Author</b>')).toBeTruthy();
    expect(card.querySelector('b, img')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('shows a message and no list when the catalog is empty', async () => {
    const screen = await openCatalog(api({ books: booksResponse([]), me: meResponse('user') }));

    // The message is in the page from the start and only hidden, so wait until it is shown.
    const message = screen.getByText('Ingen bøger i kataloget endnu.');
    await vi.waitFor(() => expect(message.hidden).toBe(false));
    expect(screen.queryByRole('list')).toBeNull();
  });

  it.each([
    ['a 401 answer', () => Response.json({ error: 'Authentication required' }, { status: 401 })],
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['an answer that is not a list', () => Response.json({ books: [] })],
  ])('shows an error and no list after %s', async (_case, answer) => {
    const screen = await openCatalog(api({ books: answer(), me: meResponse('user') }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows an error and no list when the catalog request fails', async () => {
    const fetchApi = vi.fn((url) =>
      url === '/api/books'
        ? Promise.reject(new Error('Network unavailable'))
        : Promise.resolve(meResponse('user')),
    );
    const screen = await openCatalog(fetchApi);

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
