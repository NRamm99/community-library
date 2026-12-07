import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as books from '../src/repositories/bookRepository.js';
import * as loans from '../src/repositories/loanRepository.js';
import { returnLoan } from '../src/services/loanService.js';
import { create as notify } from '../src/services/notificationService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  markAvailable: vi.fn(),
  markNeedsReshelving: vi.fn(),
}));
vi.mock('../src/repositories/loanRepository.js', () => ({
  closeActiveLoan: vi.fn(),
  findByIdForBorrower: vi.fn(),
  withTransaction: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ create: vi.fn() }));

const loanId = new Types.ObjectId().toHexString();
const userId = new Types.ObjectId().toHexString();
const bookId = new Types.ObjectId();
const session = {};

beforeEach(() => {
  vi.resetAllMocks();
  loans.withTransaction.mockImplementation((work) => work(session));
  loans.findByIdForBorrower.mockResolvedValue({ book: bookId, active: true });
  loans.closeActiveLoan.mockImplementation(async ({ returnedAt }) => ({
    _id: new Types.ObjectId(loanId),
    book: bookId,
    borrower: new Types.ObjectId(userId),
    loanedAt: new Date('2026-11-04T10:00:00Z'),
    returnedAt,
    active: false,
  }));
  books.markAvailable.mockResolvedValue(true);
  books.markNeedsReshelving.mockResolvedValue(true);
  books.findById.mockResolvedValue({
    _id: bookId,
    title: 'Havet imellem os',
    shelf: { _id: new Types.ObjectId(), code: 'A02', genre: 'Romaner' },
  });
});

describe('returnLoan reshelving task', () => {
  it('creates one volunteer task for the book in the same transaction', async () => {
    await returnLoan({ loanId, userId, placement: 'unknown' });

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      {
        audience: 'volunteer',
        type: 'needs_reshelving',
        referenceType: 'book',
        referenceId: bookId,
        book: { title: 'Havet imellem os', shelf: { code: 'A02', genre: 'Romaner' } },
      },
      { session },
    );
  });

  it('never gives the returner to the task', async () => {
    await returnLoan({ loanId, userId, placement: 'unknown' });

    expect(JSON.stringify(notify.mock.calls)).not.toContain(userId);
  });

  it('creates a task for a book without a shelf', async () => {
    books.findById.mockResolvedValue({ _id: bookId, title: 'Uden hylde', shelf: null });

    await returnLoan({ loanId, userId, placement: 'unknown' });

    expect(notify.mock.calls[0][0].book).toEqual({ title: 'Uden hylde', shelf: null });
  });

  it('creates no task for an ordinary return', async () => {
    await returnLoan({ loanId, userId });

    expect(notify).not.toHaveBeenCalled();
  });

  it('creates no task when the book is not on loan', async () => {
    books.markNeedsReshelving.mockResolvedValue(false);

    await expect(returnLoan({ loanId, userId, placement: 'unknown' })).rejects.toThrow();

    expect(notify).not.toHaveBeenCalled();
  });
});
