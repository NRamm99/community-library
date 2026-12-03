import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchBooks } from '../src/clients/openLibraryClient.js';
import { ExternalServiceError, ValidationError } from '../src/errors/index.js';
import { lookupBooks } from '../src/services/bookLookupService.js';

vi.mock('../src/clients/openLibraryClient.js', () => ({ searchBooks: vi.fn() }));

const result = [
  { title: 'The Hobbit', author: 'J.R.R. Tolkien', publicationYear: 1937, coverUrl: null },
];

beforeEach(() => {
  vi.resetAllMocks();
  searchBooks.mockResolvedValue(result);
});

describe('lookupBooks', () => {
  it('returns what the Open Library client finds', async () => {
    expect(await lookupBooks('hobbit')).toEqual(result);
  });

  it('searches for the trimmed query', async () => {
    await lookupBooks('  hobbit  ');

    expect(searchBooks).toHaveBeenCalledWith('hobbit');
  });

  it.each([
    ['2 characters', 'ab'],
    ['100 characters', 'a'.repeat(100)],
    ['2 characters with spaces around them', '  ab  '],
  ])('accepts a query of %s', async (_case, query) => {
    await expect(lookupBooks(query)).resolves.toEqual(result);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['only spaces', '    '],
    ['one character', 'a'],
    ['one character with spaces around it', '  a  '],
    ['101 characters', 'a'.repeat(101)],
    ['a number', 42],
    ['repeated, so a list', ['hobbit', 'ring']],
    ['an object', { $ne: null }],
  ])('rejects a query that is %s without calling Open Library', async (_case, query) => {
    await expect(lookupBooks(query)).rejects.toBeInstanceOf(ValidationError);
    expect(searchBooks).not.toHaveBeenCalled();
  });

  it('lets an ExternalServiceError from the client through', async () => {
    const failure = new ExternalServiceError('Book search is currently unavailable');
    searchBooks.mockRejectedValue(failure);

    await expect(lookupBooks('hobbit')).rejects.toBe(failure);
  });
});
