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

describe('listCatalogBooks filters', () => {
  it('asks for every visible status and no other filter when the query is empty', async () => {
    await listCatalogBooks({ query: {}, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, {});
  });

  it.each([
    ['genre', { genre: 'Krimi' }, { genre: 'Krimi' }],
    ['ageGroup', { ageGroup: 'Børn' }, { ageGroup: 'Børn' }],
    ['bookType, stored as type', { bookType: 'nonfiction' }, { type: 'nonfiction' }],
  ])('passes the %s filter on', async (_name, query, expected) => {
    await listCatalogBooks({ query, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, expected);
  });

  it.each(['available', 'on_loan', 'needs_reshelving'])(
    'narrows the statuses to %s for a user',
    async (status) => {
      await listCatalogBooks({ query: { status }, role: 'user' });

      expect(findByStatuses).toHaveBeenCalledWith([status], {});
    },
  );

  it('combines all filters', async () => {
    await listCatalogBooks({
      query: { genre: 'Krimi', ageGroup: 'Voksne', bookType: 'fiction', status: 'available' },
      role: 'user',
    });

    expect(findByStatuses).toHaveBeenCalledWith(['available'], {
      genre: 'Krimi',
      ageGroup: 'Voksne',
      type: 'fiction',
    });
  });

  it('treats an empty value as no filter', async () => {
    await listCatalogBooks({
      query: { genre: '', ageGroup: '', bookType: '', status: '' },
      role: 'user',
    });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, {});
  });

  it('ignores query parameters that are not filters', async () => {
    await listCatalogBooks({ query: { q: 'skov', unknown: 'x' }, role: 'user' });

    expect(findByStatuses).toHaveBeenCalledWith(visibleStatuses, {});
  });

  it.each([
    ['genre', { genre: 'Fantasy' }],
    ['ageGroup', { ageGroup: 'Voksen' }],
    ['bookType', { bookType: 'poetry' }],
    ['status', { status: 'sold' }],
    // ASSUMPTION: values must match the allowed list exactly, including the case.
    ['genre in the wrong case', { genre: 'krimi' }],
    ['genre given twice', { genre: ['Krimi', 'Mad'] }],
    ['genre sent as an object', { genre: { $ne: 'Krimi' } }],
    ['status sent as an object', { status: { $ne: 'lost' } }],
  ])('rejects an unknown %s without querying the database', async (_name, query) => {
    await expect(listCatalogBooks({ query, role: 'admin' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(findByStatuses).not.toHaveBeenCalled();
  });

  it.each(['user', 'volunteer', 'admin', undefined])(
    'rejects the lost status for role %s',
    async (role) => {
      await expect(listCatalogBooks({ query: { status: 'lost' }, role })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(findByStatuses).not.toHaveBeenCalled();
    },
  );

  it.each(['user', undefined, 'unknown'])(
    'rejects the reported_missing status for role %s',
    async (role) => {
      await expect(
        listCatalogBooks({ query: { status: 'reported_missing' }, role }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(findByStatuses).not.toHaveBeenCalled();
    },
  );

  it.each(['volunteer', 'admin'])('allows reported_missing for a %s', async (role) => {
    await listCatalogBooks({ query: { status: 'reported_missing' }, role });

    expect(findByStatuses).toHaveBeenCalledWith(['reported_missing'], {});
  });
});
