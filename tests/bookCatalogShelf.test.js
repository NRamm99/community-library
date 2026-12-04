import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findByStatuses } from '../src/repositories/bookRepository.js';
import { listCatalogBooks } from '../src/services/bookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findByStatuses: vi.fn() }));

function storedBook(fields) {
  return { _id: { toString: () => 'book-id' }, title: 'Book', author: 'Author', ...fields };
}

beforeEach(() => vi.resetAllMocks());

describe('listCatalogBooks shelf', () => {
  it('returns the shelf code and genre and nothing else about the shelf', async () => {
    findByStatuses.mockResolvedValue([
      storedBook({
        status: 'available',
        shelfId: 'shelf-id',
        shelf: { _id: 'shelf-id', code: 'B01', genre: 'Natur og fagbøger' },
      }),
    ]);

    const [book] = await listCatalogBooks();

    expect(book.shelf).toEqual({ code: 'B01', genre: 'Natur og fagbøger' });
    expect(book).not.toHaveProperty('shelfId');
  });

  it.each([
    ['is not set', undefined],
    ['is null', null],
  ])('returns a null shelf when the book shelf %s', async (_case, shelf) => {
    findByStatuses.mockResolvedValue([storedBook({ status: 'needs_reshelving', shelf })]);

    expect((await listCatalogBooks())[0].shelf).toBeNull();
  });

  it('exposes nothing about a borrower even when the stored book has such fields', async () => {
    findByStatuses.mockResolvedValue([
      storedBook({
        status: 'on_loan',
        borrowerId: 'private-id',
        borrowerName: 'Private Name',
        borrowerEmail: 'private@example.test',
        loan: { borrowerId: 'private-id' },
      }),
    ]);

    const [book] = await listCatalogBooks();

    expect(Object.keys(book).sort()).toEqual([
      'author',
      'coverUrl',
      'id',
      'shelf',
      'status',
      'title',
    ]);
  });
});
