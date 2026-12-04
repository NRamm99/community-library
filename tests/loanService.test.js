import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError } from '../src/errors/index.js';
import * as bookRepository from '../src/repositories/bookRepository.js';
import * as loanRepository from '../src/repositories/loanRepository.js';
import { borrowBook } from '../src/services/loanService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  markOnLoan: vi.fn(),
}));

vi.mock('../src/repositories/loanRepository.js', () => ({
  prepareLoans: vi.fn(),
  create: vi.fn(),
  withTransaction: vi.fn(),
}));

const bookId = new Types.ObjectId();
const userId = new Types.ObjectId();
const loanedAt = new Date('2026-12-04T10:00:00Z');

function book(status) {
  return { _id: bookId, title: 'Havet imellem os', status };
}

beforeEach(() => {
  vi.resetAllMocks();
  loanRepository.withTransaction.mockImplementation((work) => work({}));
});

describe('borrowBook', () => {
  it('returns the new loan without the borrower when the book was available', async () => {
    const loanId = new Types.ObjectId();
    bookRepository.markOnLoan.mockResolvedValue(book('on_loan'));
    loanRepository.create.mockImplementation(async (fields) => ({
      _id: loanId,
      ...fields,
      loanedAt,
      returnedAt: null,
      active: true,
    }));

    const loan = await borrowBook({ bookId: bookId.toString(), userId: userId.toString() });

    expect(loan).toEqual({
      id: loanId.toString(),
      bookId: bookId.toString(),
      loanedAt,
      returnedAt: null,
      active: true,
    });
  });

  it.each(['on_loan', 'needs_reshelving', 'reported_missing'])(
    'throws a conflict when the book is %s',
    async (status) => {
      bookRepository.markOnLoan.mockResolvedValue(null);
      bookRepository.findById.mockResolvedValue(book(status));

      await expect(
        borrowBook({ bookId: bookId.toString(), userId: userId.toString(), role: 'user' }),
      ).rejects.toBeInstanceOf(ConflictError);
    },
  );

  it('throws not found for an unknown book', async () => {
    bookRepository.markOnLoan.mockResolvedValue(null);
    bookRepository.findById.mockResolvedValue(null);

    await expect(
      borrowBook({ bookId: bookId.toString(), userId: userId.toString(), role: 'user' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each(['user', 'volunteer'])('throws not found for a lost book to a %s', async (role) => {
    bookRepository.markOnLoan.mockResolvedValue(null);
    bookRepository.findById.mockResolvedValue(book('lost'));

    await expect(
      borrowBook({ bookId: bookId.toString(), userId: userId.toString(), role }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws a conflict when an admin tries to borrow a lost book', async () => {
    // ASSUMPTION: Admins can see lost books, so for them a lost book is "not available" (409).
    bookRepository.markOnLoan.mockResolvedValue(null);
    bookRepository.findById.mockResolvedValue(book('lost'));

    await expect(
      borrowBook({ bookId: bookId.toString(), userId: userId.toString(), role: 'admin' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
