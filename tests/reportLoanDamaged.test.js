import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as loans from '../src/repositories/loanRepository.js';
import * as reports from '../src/repositories/reportRepository.js';
import { reportLoanProblem } from '../src/services/reportService.js';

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
const input = { loanId, userId, type: 'damaged_by_borrower', note: ' Kaffe på side 12. ' };

beforeEach(() => {
  vi.resetAllMocks();
  loans.findByIdForBorrower.mockResolvedValue({ _id: loanId, book: bookId, active: true });
  reports.create.mockImplementation(async (fields) => ({
    _id: reportId,
    createdAt,
    closedAt: null,
    ...fields,
  }));
});

describe('reportLoanProblem for damaged_by_borrower', () => {
  it('saves the report with the trimmed note and returns it', async () => {
    const result = await reportLoanProblem(input);

    expect(result).toEqual({
      id: reportId.toString(),
      loanId,
      bookId: bookId.toString(),
      type: 'damaged_by_borrower',
      createdAt,
    });
    expect(reports.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'damaged_by_borrower',
        note: 'Kaffe på side 12.',
        userId,
        loanId,
        bookId,
      }),
      expect.anything(),
    );
  });

  it('saves the report without a note', async () => {
    await reportLoanProblem({ ...input, note: undefined });

    expect(reports.create).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
      expect.anything(),
    );
  });

  it('leaves the loan and the book unchanged', async () => {
    await reportLoanProblem(input);

    expect(loans.closeActiveLoan).not.toHaveBeenCalled();
    expect(books.markLost).not.toHaveBeenCalled();
    expect(reports.withReportTransaction).not.toHaveBeenCalled();
  });

  it("throws NotFoundError for another member's or unknown loan and saves nothing", async () => {
    loans.findByIdForBorrower.mockResolvedValue(null);

    await expect(reportLoanProblem(input)).rejects.toBeInstanceOf(NotFoundError);
    expect(reports.create).not.toHaveBeenCalled();
  });

  it('throws ConflictError for a loan that is no longer active and saves nothing', async () => {
    loans.findByIdForBorrower.mockResolvedValue({ _id: loanId, book: bookId, active: false });

    await expect(reportLoanProblem(input)).rejects.toBeInstanceOf(ConflictError);
    expect(reports.create).not.toHaveBeenCalled();
  });

  it.each([
    ['a note that is too long', { note: 'a'.repeat(2001) }],
    ['a note that is not text', { note: { $ne: null } }],
    ['an invalid loan id', { loanId: 'not-an-id' }],
    ['an object as loan id', { loanId: { $ne: null } }],
    ['an invalid user id', { userId: 'not-an-id' }],
  ])('throws ValidationError for %s and saves nothing', async (_label, change) => {
    await expect(reportLoanProblem({ ...input, ...change })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(reports.create).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    'unknown',
    'damaged_at_loan',
    'worn_out',
    'not_on_shelf',
    { $ne: null },
  ])('throws ValidationError for the type %o and saves nothing', async (type) => {
    await expect(reportLoanProblem({ ...input, type })).rejects.toBeInstanceOf(ValidationError);
    expect(reports.create).not.toHaveBeenCalled();
  });
});
