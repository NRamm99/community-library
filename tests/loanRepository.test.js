import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ConflictError } from '../src/errors/index.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import {
  create,
  findActiveByBorrower,
  prepareLoans,
  withTransaction,
} from '../src/repositories/loanRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('loanRepository', () => {
  const getConnection = useTestDatabase();

  function loans() {
    return getConnection().db.collection('loans');
  }

  it('saves a new loan as active and not returned', async () => {
    await prepareLoans();
    const book = new Types.ObjectId();
    const borrower = new Types.ObjectId();

    const loan = await create({ book, borrower });

    expect(loan).toMatchObject({ book, borrower, returnedAt: null, active: true });
    expect(loan.loanedAt).toBeInstanceOf(Date);
    expect(await loans().countDocuments({ _id: loan._id })).toBe(1);
  });

  it('refuses a second active loan of the same book', async () => {
    await prepareLoans();
    const book = new Types.ObjectId();
    await create({ book, borrower: new Types.ObjectId() });

    await expect(create({ book, borrower: new Types.ObjectId() })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await loans().countDocuments({ book })).toBe(1);
  });

  it('allows a new loan when the earlier loan of the book has ended', async () => {
    await prepareLoans();
    const book = new Types.ObjectId();
    await loans().insertOne({
      book,
      borrower: new Types.ObjectId(),
      loanedAt: new Date('2026-01-01T10:00:00Z'),
      returnedAt: new Date('2026-01-10T10:00:00Z'),
      active: false,
    });

    await create({ book, borrower: new Types.ObjectId() });

    expect(await loans().countDocuments({ book })).toBe(2);
  });

  it('does not keep a loan created in a failed transaction', async () => {
    await prepareLoans();
    const book = new Types.ObjectId();
    const abort = new Error('Abort loan');

    await expect(
      withTransaction(async (session) => {
        await create({ book, borrower: new Types.ObjectId() }, { session });
        throw abort;
      }),
    ).rejects.toBe(abort);

    expect(await loans().countDocuments({ book })).toBe(0);
  });

  it('finds only the active loans of a borrower, oldest first, with title and author', async () => {
    await prepareLoans();
    const borrower = new Types.ObjectId();
    const addBook = (title, author) =>
      createBook({
        title,
        author,
        genre: 'Roman',
        type: 'fiction',
        ageGroup: 'Voksne',
        status: 'on_loan',
      });
    const newer = await addBook('Havet imellem os', 'Alma Beck');
    const older = await addBook('Stille vand', 'Bo Holm');
    await create({ book: newer._id, borrower, loanedAt: new Date('2026-11-20T10:00:00Z') });
    await create({ book: older._id, borrower, loanedAt: new Date('2026-08-01T10:00:00Z') });
    await create({ book: new Types.ObjectId(), borrower: new Types.ObjectId() });
    await loans().insertOne({
      book: new Types.ObjectId(),
      borrower,
      loanedAt: new Date('2026-01-01T10:00:00Z'),
      returnedAt: new Date('2026-01-10T10:00:00Z'),
      active: false,
    });

    const found = await findActiveByBorrower(borrower);

    expect(found.map(({ book }) => ({ title: book.title, author: book.author }))).toEqual([
      { title: 'Stille vand', author: 'Bo Holm' },
      { title: 'Havet imellem os', author: 'Alma Beck' },
    ]);
    expect(found.map(({ loanedAt }) => loanedAt.toISOString())).toEqual([
      '2026-08-01T10:00:00.000Z',
      '2026-11-20T10:00:00.000Z',
    ]);
  });

  it('finds the cover and shelf of the books in active loans', async () => {
    await prepareLoans();
    await seedShelves([{ code: 'A03', genre: 'Romaner' }]);
    const shelf = await findByCode('A03');
    const borrower = new Types.ObjectId();
    const book = await createBook({
      title: 'Månen over Møllegade',
      author: 'Sofie Holm',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'on_loan',
      coverUrl: 'https://covers.example.test/maanen.jpg',
      shelfId: shelf._id,
    });
    await create({ book: book._id, borrower });

    const [found] = await findActiveByBorrower(borrower);

    expect(found.book).toMatchObject({
      coverUrl: 'https://covers.example.test/maanen.jpg',
      shelf: { code: 'A03', genre: 'Romaner' },
    });
  });
});
