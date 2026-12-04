import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors/index.js';
import { findAll, updateDetails } from '../src/repositories/bookRepository.js';
import { listAdminBooks, updateBook } from '../src/services/adminBookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findAll: vi.fn(),
  updateDetails: vi.fn(),
}));

const bookId = '65f0c0ffee0000000000abcd';
let book;

function storedBook(overrides = {}) {
  return {
    _id: bookId,
    title: 'Havet imellem os',
    author: 'Alma Beck',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    publicationYear: 2023,
    description: 'En roman.',
    coverUrl: 'https://example.test/cover.jpg',
    status: 'on_loan',
    shelf: { code: 'A02', genre: 'Romaner', _id: 'internal-shelf-id' },
    shelfId: 'internal-shelf-id',
    __v: 0,
    ...overrides,
  };
}

function publicBook(overrides = {}) {
  return {
    id: bookId,
    title: 'Havet imellem os',
    author: 'Alma Beck',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    publicationYear: 2023,
    description: 'En roman.',
    coverUrl: 'https://example.test/cover.jpg',
    status: 'on_loan',
    shelf: { code: 'A02', genre: 'Romaner' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  book = storedBook();
  findAll.mockImplementation(async () => [book]);
  updateDetails.mockImplementation(async (id, fields) => {
    if (id !== bookId) return null;
    book = { ...book, ...fields };
    return book;
  });
});

describe('listAdminBooks', () => {
  it('returns book details without internal database fields', async () => {
    expect(await listAdminBooks()).toEqual([publicBook()]);
  });

  it('returns an empty list when there are no books', async () => {
    findAll.mockResolvedValue([]);

    expect(await listAdminBooks()).toEqual([]);
  });

  // ASSUMPTION: the admin collection includes lost books so their metadata can be corrected too.
  it('includes lost books in the admin collection', async () => {
    book.status = 'lost';

    expect(await listAdminBooks()).toEqual([publicBook({ status: 'lost' })]);
  });

  it('returns null for optional details and a shelf that are not registered', async () => {
    book = storedBook({
      publicationYear: undefined,
      description: undefined,
      coverUrl: undefined,
      shelf: null,
    });

    expect(await listAdminBooks()).toEqual([
      publicBook({ publicationYear: null, description: null, coverUrl: null, shelf: null }),
    ]);
  });
});

describe('updateBook', () => {
  it('trims a corrected title and preserves every other book field', async () => {
    const before = structuredClone(book);

    expect(await updateBook({ bookId, input: { title: '  Den rettede titel  ' } })).toEqual(
      publicBook({ title: 'Den rettede titel' }),
    );
    expect(book).toEqual({ ...before, title: 'Den rettede titel' });
  });

  // ASSUMPTION: ADM-13 edits metadata; cover changes belong to ADM-14 and shelf/status stay protected.
  it('updates all editable metadata together using the existing donation field rules', async () => {
    const fields = {
      title: 'En ny titel',
      author: 'En anden forfatter',
      genre: 'Natur',
      type: 'nonfiction',
      ageGroup: 'Unge',
      publicationYear: 2020,
      description: 'En ny beskrivelse.',
    };

    expect(await updateBook({ bookId, input: fields })).toEqual(publicBook(fields));
    expect(book).toEqual(storedBook(fields));
  });

  it('allows clearing the optional description and publication year', async () => {
    expect(
      await updateBook({ bookId, input: { description: null, publicationYear: null } }),
    ).toEqual(publicBook({ description: null, publicationYear: null }));
    expect(book.description).toBeNull();
    expect(book.publicationYear).toBeNull();
  });

  it('trims the author and description', async () => {
    expect(
      await updateBook({ bookId, input: { author: '  Alma Beck  ', description: '  Rettet.  ' } }),
    ).toMatchObject({ author: 'Alma Beck', description: 'Rettet.' });
    expect(book.author).toBe('Alma Beck');
    expect(book.description).toBe('Rettet.');
  });

  // ASSUMPTION: metadata uses the same length limits as newly donated books.
  it('accepts text at the existing maximum lengths', async () => {
    const fields = {
      title: 't'.repeat(200),
      author: 'a'.repeat(200),
      description: 'd'.repeat(2000),
    };

    expect(await updateBook({ bookId, input: fields })).toEqual(publicBook(fields));
  });

  it.each([1, new Date().getFullYear()])('accepts publication year %s', async (publicationYear) => {
    expect(await updateBook({ bookId, input: { publicationYear } })).toEqual(
      publicBook({ publicationYear }),
    );
  });

  const invalidUpdates = [
    ['missing input', undefined],
    ['null input', null],
    ['an array body', []],
    ['a text body', 'title'],
    ['an empty update', {}],
    ['an empty title', { title: '' }],
    ['a whitespace title', { title: '   ' }],
    ['a null title', { title: null }],
    ['a numeric title', { title: 12 }],
    ['an object title', { title: { $ne: null } }],
    ['an array title', { title: ['Title'] }],
    ['a title longer than 200 characters', { title: 't'.repeat(201) }],
    ['an empty author', { author: '  ' }],
    ['a null author', { author: null }],
    ['a numeric author', { author: 12 }],
    ['an author longer than 200 characters', { author: 'a'.repeat(201) }],
    ['an unknown genre', { genre: 'Unknown' }],
    ['an object genre', { genre: { $ne: null } }],
    ['an unknown type', { type: 'poetry' }],
    ['an array type', { type: ['fiction'] }],
    ['an unknown age group', { ageGroup: 'Unknown' }],
    ['a null age group', { ageGroup: null }],
    ['a numeric description', { description: 12 }],
    ['an object description', { description: { $ne: null } }],
    ['a description longer than 2000 characters', { description: 'd'.repeat(2001) }],
    ['year zero', { publicationYear: 0 }],
    ['a negative year', { publicationYear: -1 }],
    ['a fractional year', { publicationYear: 2020.5 }],
    ['a text year', { publicationYear: '2020' }],
    ['an object year', { publicationYear: { $gt: 1 } }],
    ['a future year', { publicationYear: new Date().getFullYear() + 1 }],
    ['a status change', { status: 'available' }],
    ['a shelf change', { shelfId: '65f0c0ffee0000000000abce' }],
    ['a cover change reserved for ADM-14', { coverUrl: 'https://example.test/new.jpg' }],
    ['an id change', { _id: '65f0c0ffee0000000000abce' }],
    ['a database update operator', { $set: { title: 'Changed' } }],
    ['an unknown field', { unexpected: true }],
    ['a permitted field mixed with a protected field', { title: 'Changed', status: 'available' }],
  ];

  it.each(invalidUpdates)('rejects %s without changing stored data', async (_label, input) => {
    const before = structuredClone(book);

    await expect(updateBook({ bookId, input })).rejects.toBeInstanceOf(ValidationError);

    expect(book).toEqual(before);
  });

  it('throws NotFoundError when the book does not exist', async () => {
    const before = structuredClone(book);

    await expect(
      updateBook({ bookId: '65f0c0ffee0000000000abce', input: { title: 'Corrected' } }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(book).toEqual(before);
  });
});
