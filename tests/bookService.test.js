import { expect, it, vi } from 'vitest';
import { findByStatuses } from '../src/repositories/bookRepository.js';
import { listCatalogBooks } from '../src/services/bookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findByStatuses: vi.fn() }));

it('lists the visible statuses and exposes only catalog fields', async () => {
  const statuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing'];
  const books = statuses.map((status, index) => ({
    _id: { toString: () => String(index) },
    title: 'Book',
    author: 'Author',
    status,
    borrowerId: 'private',
    loan: { borrowerId: 'private' },
  }));
  findByStatuses.mockImplementation(async (requestedStatuses) =>
    books.filter(({ status }) => requestedStatuses.includes(status)),
  );

  expect(await listCatalogBooks()).toEqual(
    statuses.map((status, index) => ({
      id: String(index),
      title: 'Book',
      author: 'Author',
      coverUrl: null,
      status,
      shelf: null,
    })),
  );
  expect(findByStatuses).toHaveBeenCalledWith(statuses, {});
});
