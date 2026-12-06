import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as bookRepository from '../src/repositories/bookRepository.js';
import * as loanRepository from '../src/repositories/loanRepository.js';
import { returnLoan } from '../src/services/loanService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ markAvailable: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({
  findByIdForBorrower: vi.fn(),
  closeActiveLoan: vi.fn(),
  withTransaction: vi.fn(),
}));

const loanId = new Types.ObjectId().toString();
const userId = new Types.ObjectId().toString();
const bookId = new Types.ObjectId();

beforeEach(() => {
  vi.resetAllMocks();
  loanRepository.withTransaction.mockImplementation((work) => work({}));
});

describe('returnLoan', () => {
  it('rejects an invalid loan id with a validation error', async () => {
    await expect(returnLoan({ loanId: 'invalid', userId })).rejects.toBeInstanceOf(ValidationError);
  });

  it('throws not found when the loan is unavailable to the member', async () => {
    loanRepository.findByIdForBorrower.mockResolvedValue(null);

    await expect(returnLoan({ loanId, userId })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws a conflict when the loan was already closed', async () => {
    loanRepository.findByIdForBorrower.mockResolvedValue({ book: bookId, active: false });

    await expect(returnLoan({ loanId, userId })).rejects.toBeInstanceOf(ConflictError);
  });

  it('returns the closed loan without the borrower', async () => {
    const loanedAt = new Date('2026-11-04T10:00:00Z');
    loanRepository.findByIdForBorrower.mockResolvedValue({ book: bookId, active: true });
    loanRepository.closeActiveLoan.mockImplementation(async ({ returnedAt }) => ({
      _id: new Types.ObjectId(loanId),
      book: bookId,
      borrower: new Types.ObjectId(userId),
      loanedAt,
      returnedAt,
      active: false,
    }));
    bookRepository.markAvailable.mockResolvedValue(true);

    // ASSUMPTION: The return response uses the same public fields as borrowing.
    expect(await returnLoan({ loanId, userId })).toEqual({
      id: loanId,
      bookId: bookId.toString(),
      loanedAt,
      returnedAt: expect.any(Date),
      active: false,
    });
  });
});
