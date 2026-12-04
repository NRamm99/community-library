import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchBooks } from '../src/clients/openLibraryClient.js';
import { ExternalServiceError } from '../src/errors/index.js';

// A saved response from Open Library. The automatic tests never call the real service.
const sampleResponse = JSON.parse(
  readFileSync(new URL('./fixtures/openLibrarySearch.json', import.meta.url), 'utf8'),
);

let fetchMock;

function respondWith(body, init) {
  fetchMock.mockResolvedValue(Response.json(body, init));
}

function respondWithDocs(docs) {
  respondWith({ docs });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('searchBooks', () => {
  it('turns the books in a response into title, author, publication year and cover URL', async () => {
    respondWith(sampleResponse);

    expect(await searchBooks('hobbit')).toEqual([
      {
        title: 'The Hobbit',
        author: 'J.R.R. Tolkien',
        publicationYear: 1937,
        coverUrl: 'https://covers.openlibrary.org/b/id/14627509-M.jpg',
      },
      {
        title: 'The Hobbit',
        author: 'Charles Dixon',
        publicationYear: 1990,
        coverUrl: 'https://covers.openlibrary.org/b/id/8406766-M.jpg',
      },
      {
        title: 'The Hobbit & The Lord of the Rings [collection/set]',
        author: 'J.R.R. Tolkien',
        publicationYear: 1979,
        coverUrl: 'https://covers.openlibrary.org/b/id/255844-M.jpg',
      },
    ]);
  });

  it('does not expose the raw Open Library fields', async () => {
    respondWith(sampleResponse);

    const [book] = await searchBooks('hobbit');

    expect(Object.keys(book).sort()).toEqual(['author', 'coverUrl', 'publicationYear', 'title']);
  });

  it('asks the search endpoint for a few small fields, at most ten results, and encodes the query', async () => {
    respondWith(sampleResponse);

    await searchBooks('the hobbit & more');

    const [url, options] = fetchMock.mock.calls[0];
    const requested = new URL(url);
    expect(requested.origin + requested.pathname).toBe('https://openlibrary.org/search.json');
    expect(requested.searchParams.get('q')).toBe('the hobbit & more');
    expect(requested.searchParams.get('fields')).toBe(
      'key,title,author_name,first_publish_year,cover_i',
    );
    expect(requested.searchParams.get('limit')).toBe('10');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns an empty list when Open Library finds nothing', async () => {
    respondWithDocs([]);

    expect(await searchBooks('qwertyuiop')).toEqual([]);
  });

  it('returns at most ten books even if Open Library sends more', async () => {
    respondWithDocs(Array.from({ length: 12 }, (_, index) => ({ title: `Book ${index}` })));

    expect(await searchBooks('book')).toHaveLength(10);
  });

  it('uses null for the fields a book is missing', async () => {
    respondWithDocs([{ title: 'Only a title' }]);

    expect(await searchBooks('title')).toEqual([
      { title: 'Only a title', author: null, publicationYear: null, coverUrl: null },
    ]);
  });

  it.each([
    ['an empty author list', { author_name: [] }],
    ['an author list with a non-string', { author_name: [42] }],
    ['an author that is not a list', { author_name: 'Someone' }],
  ])('uses a null author for %s', async (_case, fields) => {
    respondWithDocs([{ title: 'Book', ...fields }]);

    expect((await searchBooks('book'))[0].author).toBeNull();
  });

  it.each([
    ['a text', 'not-a-number'],
    ['a path', '../secret'],
    ['a fraction', 1.5],
    ['a negative number', -1],
  ])('uses a null cover for cover_i being %s so no other URL can be built', async (_case, id) => {
    respondWithDocs([{ title: 'Book', cover_i: id }]);

    expect((await searchBooks('book'))[0].coverUrl).toBeNull();
  });

  it('uses a null publication year when first_publish_year is not a whole year', async () => {
    respondWithDocs([{ title: 'Book', first_publish_year: '1937' }]);

    expect((await searchBooks('book'))[0].publicationYear).toBeNull();
  });

  it('skips entries without a usable title', async () => {
    respondWithDocs([
      { author_name: ['No Title'] },
      { title: '   ' },
      { title: 42 },
      null,
      'text',
      { title: 'Kept' },
    ]);

    expect(await searchBooks('book')).toEqual([
      { title: 'Kept', author: null, publicationYear: null, coverUrl: null },
    ]);
  });

  describe('when Open Library cannot give a usable answer', () => {
    async function expectBadGateway() {
      const failure = await searchBooks('hobbit').catch((error) => error);

      expect(failure).toBeInstanceOf(ExternalServiceError);
      expect(failure.status).toBe(502);
      expect(failure.message).toBe('Book search is currently unavailable');
    }

    it('throws an ExternalServiceError when the request fails', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));

      await expectBadGateway();
    });

    it('throws an ExternalServiceError when the request times out', async () => {
      fetchMock.mockRejectedValue(new DOMException('The operation timed out', 'TimeoutError'));

      await expectBadGateway();
    });

    it.each([500, 503, 429, 404])(
      'throws an ExternalServiceError for status %i',
      async (status) => {
        respondWith({ error: 'Something went wrong' }, { status });

        await expectBadGateway();
      },
    );

    it('throws an ExternalServiceError when the answer is not JSON', async () => {
      fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>'));

      await expectBadGateway();
    });

    it.each([
      ['has no docs', {}],
      ['has docs that is not a list', { docs: 'nothing' }],
      ['is not an object', 'text'],
      ['is null', null],
    ])('throws an ExternalServiceError when the answer %s', async (_case, body) => {
      respondWith(body);

      await expectBadGateway();
    });
  });
});
