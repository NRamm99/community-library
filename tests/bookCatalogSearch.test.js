import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import { findByStatuses } from '../src/repositories/bookRepository.js';
import { listCatalogBooks } from '../src/services/bookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findByStatuses: vi.fn() }));

const visibleStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing'];

beforeEach(() => {
  vi.resetAllMocks();
  findByStatuses.mockResolvedValue([]);
});

describe('listCatalogBooks search', () => {
  it('passes the search text on to the repository', async () => {
    await listCatalogBooks({ query: { q: 'skov' }, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, { search: 'skov' });
  });

  it('trims the search text', async () => {
    await listCatalogBooks({ query: { q: '  skov  ' }, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, { search: 'skov' });
  });

  it.each(['', '   '])('treats %j as no search', async (q) => {
    await listCatalogBooks({ query: { q }, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, {});
  });

  it('combines the search with the filters', async () => {
    await listCatalogBooks({
      query: { q: 'skov', genre: 'Natur', status: 'available' },
      role: 'user',
    });

    expect(findByStatuses).toHaveBeenCalledWith(['available'], { genre: 'Natur', search: 'skov' });
  });

  it('accepts a search text of 100 characters', async () => {
    await listCatalogBooks({ query: { q: 'a'.repeat(100) }, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, { search: 'a'.repeat(100) });
  });

  it.each([
    ['longer than 100 characters', 'a'.repeat(101)],
    ['a list', ['a', 'b']],
    ['an object', { $ne: 'x' }],
  ])('rejects a search text that is %s', async (_case, q) => {
    await expect(listCatalogBooks({ query: { q }, role: 'user' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(findByStatuses).not.toHaveBeenCalled();
  });
});
