import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import { findById } from '../src/repositories/bookRepository.js';
import { findByIdForBorrower } from '../src/repositories/loanRepository.js';
import { create } from '../src/repositories/reportRepository.js';
import { createBookReport, createLoanReport } from '../src/services/reportService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findById: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({ findByIdForBorrower: vi.fn() }));
vi.mock('../src/repositories/reportRepository.js', () => ({ create: vi.fn() }));

const bookId = '65f0c0ffee0000000000abcd';
const loanId = '65f0c0ffee0000000000abce';
const userId = '65f0c0ffee0000000000abcf';
const otherUserId = '65f0c0ffee0000000000abd0';
const otherBookId = '65f0c0ffee0000000000abd1';
const reportId = '65f0c0ffee0000000000abd2';
const createdAt = new Date('2026-12-04T10:00:00Z');
const loanTypes = ['lost_by_borrower', 'damaged_by_borrower', 'damaged_at_loan', 'worn_out'];
let loan;
let book;
let reports;
let expectedSession;

beforeEach(() => {
  vi.resetAllMocks();
  loan = { _id: loanId, book: bookId, borrower: userId, active: true };
  book = { _id: bookId, title: 'Havet imellem os', status: 'available' };
  reports = [];
  expectedSession = undefined;

  findByIdForBorrower.mockImplementation(async (query, { session } = {}) => {
    if (session !== expectedSession) throw new Error('Loan lookup used a different session');
    return query.loanId === loanId && query.borrowerId === userId ? loan : null;
  });
  findById.mockImplementation(async (id, { session } = {}) => {
    if (session !== expectedSession) throw new Error('Book lookup used a different session');
    return id === bookId ? book : null;
  });
  create.mockImplementation(async (fields, { session } = {}) => {
    if (session !== expectedSession) throw new Error('Report write used a different session');
    const report = {
      _id: reportId,
      loanId: null,
      note: null,
      createdAt,
      closedAt: null,
      resolution: null,
      ...fields,
    };
    reports.push(report);
    return report;
  });
});

describe('createLoanReport', () => {
  it.each(loanTypes)("persists a %s report on the current borrower's active loan", async (type) => {
    const result = await createLoanReport({ loanId, userId, type, note: 'The book is damaged.' });

    expect(result).toEqual({
      _id: reportId,
      type,
      bookId,
      loanId,
      userId,
      note: 'The book is damaged.',
      createdAt,
      closedAt: null,
      resolution: null,
    });
    expect(reports).toEqual([result]);
    expect(loan).toEqual({ _id: loanId, book: bookId, borrower: userId, active: true });
  });

  it('derives the book from the loan instead of trusting an extra book id', async () => {
    const result = await createLoanReport({
      loanId,
      userId,
      type: 'damaged_at_loan',
      bookId: otherBookId,
    });

    expect(result.bookId).toBe(bookId);
    expect(result.loanId).toBe(loanId);
    expect(reports).toEqual([result]);
  });

  it('trims an optional note', async () => {
    const result = await createLoanReport({
      loanId,
      userId,
      type: 'worn_out',
      note: '  Loose pages.  ',
    });

    expect(result.note).toBe('Loose pages.');
    expect(reports[0].note).toBe('Loose pages.');
  });

  it.each([undefined, null, '', '   '])('normalizes an empty note %s to null', async (note) => {
    const result = await createLoanReport({ loanId, userId, type: 'worn_out', note });

    expect(result.note).toBeNull();
    expect(reports[0].note).toBeNull();
  });

  // ASSUMPTION: optional report notes are limited to 2000 characters, like book descriptions.
  it('accepts a note at the maximum length', async () => {
    const note = 'a'.repeat(2000);

    expect((await createLoanReport({ loanId, userId, type: 'worn_out', note })).note).toBe(note);
    expect(reports[0].note).toBe(note);
  });

  it("returns the same not-found error for a missing loan and another member's loan", async () => {
    const missingError = await createLoanReport({
      loanId: otherBookId,
      userId,
      type: 'damaged_at_loan',
    }).catch((error) => error);
    const foreignError = await createLoanReport({
      loanId,
      userId: otherUserId,
      type: 'damaged_at_loan',
    }).catch((error) => error);

    expect(missingError).toBeInstanceOf(NotFoundError);
    expect(foreignError).toBeInstanceOf(NotFoundError);
    expect(foreignError.message).toBe(missingError.message);
    expect(reports).toEqual([]);
  });

  it('rejects a closed loan without persisting a report', async () => {
    loan.active = false;

    await expect(
      createLoanReport({ loanId, userId, type: 'damaged_at_loan' }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(reports).toEqual([]);
    expect(loan.active).toBe(false);
  });

  it.each([undefined, null, 'unknown', 'not_on_shelf', 42, {}, []])(
    'rejects the unsupported loan-report type %s',
    async (type) => {
      await expect(createLoanReport({ loanId, userId, type })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(reports).toEqual([]);
    },
  );

  it.each([42, true, {}, [], 'a'.repeat(2001)])('rejects the invalid note %s', async (note) => {
    await expect(
      createLoanReport({ loanId, userId, type: 'damaged_at_loan', note }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(reports).toEqual([]);
  });

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }, [loanId]])(
    'rejects the malformed loan id %s before persisting a report',
    async (invalidLoanId) => {
      await expect(
        createLoanReport({ loanId: invalidLoanId, userId, type: 'damaged_at_loan' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(reports).toEqual([]);
    },
  );

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }, [userId]])(
    'rejects the malformed reporter id %s',
    async (invalidUserId) => {
      await expect(
        createLoanReport({ loanId, userId: invalidUserId, type: 'damaged_at_loan' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(reports).toEqual([]);
    },
  );

  it('uses the supplied transaction session for both ownership lookup and persistence', async () => {
    const session = {};
    expectedSession = session;

    const result = await createLoanReport(
      { loanId, userId, type: 'damaged_by_borrower' },
      { session },
    );

    expect(reports).toEqual([result]);
    expect(result).toMatchObject({ bookId, loanId, userId, type: 'damaged_by_borrower' });
  });

  it('propagates a persistence failure without returning a successful report', async () => {
    const failure = new Error('Database unavailable');
    create.mockRejectedValue(failure);

    await expect(createLoanReport({ loanId, userId, type: 'worn_out' })).rejects.toBe(failure);
    expect(reports).toEqual([]);
  });
});

describe('createBookReport', () => {
  it('persists a shelf report with no loan and returns the saved report', async () => {
    const result = await createBookReport({
      bookId,
      userId,
      type: 'not_on_shelf',
      note: '  Not here.  ',
    });

    expect(result).toEqual({
      _id: reportId,
      type: 'not_on_shelf',
      bookId,
      loanId: null,
      userId,
      note: 'Not here.',
      createdAt,
      closedAt: null,
      resolution: null,
    });
    expect(reports).toEqual([result]);
    expect(book).toEqual({ _id: bookId, title: 'Havet imellem os', status: 'available' });
  });

  it('does not attach a caller-supplied loan to a book-only report', async () => {
    const result = await createBookReport({ bookId, userId, type: 'not_on_shelf', loanId });

    expect(result.loanId).toBeNull();
    expect(reports).toEqual([result]);
  });

  it.each([undefined, null, '', '   '])('normalizes an empty note %s to null', async (note) => {
    const result = await createBookReport({ bookId, userId, type: 'not_on_shelf', note });

    expect(result.note).toBeNull();
    expect(reports[0].note).toBeNull();
  });

  it('rejects an unknown book without persisting a report', async () => {
    await expect(
      createBookReport({ bookId: otherBookId, userId, type: 'not_on_shelf' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(reports).toEqual([]);
  });

  it.each([undefined, null, 'unknown', ...loanTypes, 42, {}, []])(
    'rejects the unsupported book-report type %s',
    async (type) => {
      await expect(createBookReport({ bookId, userId, type })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(reports).toEqual([]);
    },
  );

  it.each([42, true, {}, [], 'a'.repeat(2001)])('rejects the invalid note %s', async (note) => {
    await expect(
      createBookReport({ bookId, userId, type: 'not_on_shelf', note }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(reports).toEqual([]);
  });

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }, [bookId]])(
    'rejects the malformed book id %s',
    async (invalidBookId) => {
      await expect(
        createBookReport({ bookId: invalidBookId, userId, type: 'not_on_shelf' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(reports).toEqual([]);
    },
  );

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }, [userId]])(
    'rejects the malformed reporter id %s',
    async (invalidUserId) => {
      await expect(
        createBookReport({ bookId, userId: invalidUserId, type: 'not_on_shelf' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(reports).toEqual([]);
    },
  );

  it('uses the supplied transaction session for both book lookup and report persistence', async () => {
    const session = {};
    expectedSession = session;

    const result = await createBookReport({ bookId, userId, type: 'not_on_shelf' }, { session });

    expect(reports).toEqual([result]);
    expect(result).toMatchObject({ bookId, loanId: null, userId, type: 'not_on_shelf' });
  });
});
