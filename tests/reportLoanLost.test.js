import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as loans from '../src/repositories/loanRepository.js';
import * as reports from '../src/repositories/reportRepository.js';
import { reportLoanLost } from '../src/services/reportService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ markLost: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({
  findByIdForBorrower: vi.fn(),
  closeActiveLoan: vi.fn(),
}));
vi.mock('../src/repositories/reportRepository.js', () => ({
  create: vi.fn(),
  withReportTransaction: vi.fn(),
}));

const loanId = new Types.ObjectId().toHexString();
const userId = new Types.ObjectId().toHexString();
const bookId = new Types.ObjectId();
const reportId = new Types.ObjectId();
const createdAt = new Date('2026-12-08T10:00:00Z');
const session = {};
const input = { loanId, userId, type: 'lost_by_borrower', note: ' Mistet i toget. ' };

beforeEach(() => {
  vi.resetAllMocks();
  reports.withReportTransaction.mockImplementation((work) => work(session));
  loans.findByIdForBorrower.mockResolvedValue({ _id: loanId, book: bookId, active: true });
  loans.closeActiveLoan.mockResolvedValue({ _id: loanId, book: bookId, active: false });
  books.markLost.mockResolvedValue(true);
  reports.create.mockImplementation(async (fields) => ({
    _id: reportId,
    createdAt,
    closedAt: null,
    ...fields,
  }));
});

describe('reportLoanLost', () => {
  it('saves the report, closes the loan and marks the book lost in one transaction', async () => {
    const result = await reportLoanLost(input);

    expect(result).toEqual({
      id: reportId.toString(),
      loanId,
      bookId: bookId.toString(),
      type: 'lost_by_borrower',
      createdAt,
    });
    expect(reports.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'lost_by_borrower', note: 'Mistet i toget.', userId }),
      { session },
    );
    expect(loans.closeActiveLoan).toHaveBeenCalledWith(
      { loanId, borrowerId: userId, returnedAt: expect.any(Date) },
      { session },
    );
    expect(books.markLost).toHaveBeenCalledWith(bookId, { session });
  });

  it.each([
    [
      'another member’s or unknown loan',
      () => loans.findByIdForBorrower.mockResolvedValue(null),
      NotFoundError,
    ],
    [
      'a loan that is already closed',
      () =>
        loans.findByIdForBorrower.mockResolvedValue({ _id: loanId, book: bookId, active: false }),
      ConflictError,
    ],
    [
      'a loan closed by someone else in the meantime',
      () => loans.closeActiveLoan.mockResolvedValue(null),
      ConflictError,
    ],
    [
      'a book that is no longer on loan',
      () => books.markLost.mockResolvedValue(false),
      ConflictError,
    ],
  ])('throws for %s', async (_label, arrange, ErrorClass) => {
    arrange();

    await expect(reportLoanLost(input)).rejects.toBeInstanceOf(ErrorClass);
  });

  it('does not close the loan or change the book when the ownership check fails', async () => {
    loans.findByIdForBorrower.mockResolvedValue(null);

    await expect(reportLoanLost(input)).rejects.toBeInstanceOf(NotFoundError);

    expect(loans.closeActiveLoan).not.toHaveBeenCalled();
    expect(books.markLost).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    'unknown',
    'damaged_by_borrower',
    'damaged_at_loan',
    'worn_out',
    'not_on_shelf',
    { $ne: null },
  ])('rejects the type %o before opening a transaction', async (type) => {
    await expect(reportLoanLost({ ...input, type })).rejects.toBeInstanceOf(ValidationError);

    expect(reports.withReportTransaction).not.toHaveBeenCalled();
  });

  it.each([undefined, 'not-an-id', '123', { $ne: null }])(
    'rejects the loan id %o before opening a transaction',
    async (badId) => {
      await expect(reportLoanLost({ ...input, loanId: badId })).rejects.toBeInstanceOf(
        ValidationError,
      );

      expect(reports.withReportTransaction).not.toHaveBeenCalled();
    },
  );
});
