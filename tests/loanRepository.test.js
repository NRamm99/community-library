import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ConflictError } from '../src/errors/index.js';
import { create, prepareLoans, withTransaction } from '../src/repositories/loanRepository.js';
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
});
