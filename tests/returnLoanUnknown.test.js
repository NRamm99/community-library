import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as loans from '../src/repositories/loanRepository.js';
import { returnLoan } from '../src/services/loanService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  markAvailable: vi.fn(),
  markNeedsReshelving: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ create: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({
  closeActiveLoan: vi.fn(),
  findByIdForBorrower: vi.fn(),
  withTransaction: vi.fn(),
}));

const loanId = new Types.ObjectId().toHexString();
const userId = new Types.ObjectId().toHexString();
const bookId = new Types.ObjectId();
const session = {};
const loanedAt = new Date('2026-11-04T10:00:00Z');

beforeEach(() => {
  vi.resetAllMocks();
  loans.withTransaction.mockImplementation((work) => work(session));
  loans.findByIdForBorrower.mockResolvedValue({ book: bookId, active: true });
  loans.closeActiveLoan.mockImplementation(async ({ returnedAt }) => ({
    _id: new Types.ObjectId(loanId),
    book: bookId,
    borrower: new Types.ObjectId(userId),
    loanedAt,
    returnedAt,
    active: false,
  }));
  books.markAvailable.mockResolvedValue(true);
  books.markNeedsReshelving.mockResolvedValue(true);
  books.findById.mockResolvedValue({ _id: bookId, title: 'Havet imellem os', shelf: null });
});

describe('returning a loan without finding the shelf', () => {
  it('marks the book for reshelving in the same transaction and returns only public loan fields', async () => {
    const result = await returnLoan({ loanId, userId, placement: 'unknown' });

    expect(result).toEqual({
      id: loanId,
      bookId: bookId.toHexString(),
      loanedAt,
      returnedAt: expect.any(Date),
      active: false,
    });
    expect(loans.closeActiveLoan).toHaveBeenCalledWith(
      { loanId, borrowerId: userId, returnedAt: result.returnedAt },
      { session },
    );
    expect(books.markNeedsReshelving).toHaveBeenCalledWith(bookId, { session });
    expect(books.markAvailable).not.toHaveBeenCalled();
  });

  it.each(['known', '', null, false, 1, [], {}].map((placement) => ({ placement })))(
    'rejects placement $placement before opening a transaction',
    async ({ placement }) => {
      await expect(returnLoan({ loanId, userId, placement })).rejects.toThrow(
        new ValidationError('Invalid placement'),
      );
      expect(loans.withTransaction).not.toHaveBeenCalled();
    },
  );

  it('rejects the return when the book is no longer on loan', async () => {
    books.markNeedsReshelving.mockResolvedValue(false);

    await expect(returnLoan({ loanId, userId, placement: 'unknown' })).rejects.toThrow(
      new ConflictError('Book is not on loan'),
    );
  });
});
