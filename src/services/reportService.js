import mongoose from 'mongoose';
import { bookReportType, loanReportTypes, maxReportNoteLength } from '../domain/reportTypes.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import {
  findById as findBook,
  markFound,
  markLost,
  markMissing,
  markMissingBookLost,
} from '../repositories/bookRepository.js';
import { closeActiveLoan, findByIdForBorrower } from '../repositories/loanRepository.js';
import {
  closeOpenBookReport,
  create,
  findById as findReport,
  hasOpenBookReport,
  withReportTransaction,
} from '../repositories/reportRepository.js';
import { closeReportNotification, create as notify } from './notificationService.js';

const resolutions = ['found', 'lost'];

function validateId(id, label) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError(`Invalid ${label} id`);
}

function readNote(note) {
  if (note == null) return null;
  if (typeof note !== 'string') throw new ValidationError('Report note must be text');
  const text = note.trim();
  if (text.length > maxReportNoteLength) {
    throw new ValidationError(`Report note must not exceed ${maxReportNoteLength} characters`);
  }
  return text || null;
}

function reportFields({ type, userId, note }, allowedTypes) {
  validateId(userId, 'user');
  if (!allowedTypes.includes(type)) throw new ValidationError('Invalid report type');
  return { type, userId, note: readNote(note) };
}

// Use the caller's session for both the eligibility check and the write.
// The caller can then include the related status changes in the same transaction.
export async function createLoanReport(input, { session } = {}) {
  const { loanId, ...report } = input ?? {};
  validateId(loanId, 'loan');
  const fields = reportFields(report, loanReportTypes);
  const loan = await findByIdForBorrower({ loanId, borrowerId: fields.userId }, { session });
  if (!loan) throw new NotFoundError('Loan not found');
  if (!loan.active) throw new ConflictError('Loan is no longer active');
  return create({ ...fields, loanId: loan._id, bookId: loan.book }, { session });
}

export async function createBookReport(input, { session } = {}) {
  const { bookId, ...report } = input ?? {};
  validateId(bookId, 'book');
  const fields = reportFields(report, [bookReportType]);
  const book = await findBook(bookId, { session });
  if (!book) throw new NotFoundError('Book not found');
  return create({ ...fields, bookId: book._id }, { session });
}

function publicLoanReport(report) {
  return {
    id: report._id.toString(),
    loanId: report.loanId.toString(),
    bookId: report.bookId.toString(),
    type: report.type,
    createdAt: report.createdAt,
  };
}

// BRU-17 and BRU-18: the loan and the book stay as they are, so a single write is enough.
async function saveLoanReport(input) {
  return publicLoanReport(await createLoanReport(input));
}

// BRU-16 to BRU-18 are handled. BRU-19 adds the last loan report type.
export async function reportLoanProblem(input) {
  const handlers = {
    lost_by_borrower: reportLoanLost,
    damaged_by_borrower: saveLoanReport,
    damaged_at_loan: saveLoanReport,
  };
  const handler = Object.hasOwn(handlers, input?.type) ? handlers[input.type] : null;
  if (!handler) throw new ValidationError('Invalid report type');
  return handler(input);
}

// BRU-16: closes the loan and marks the book lost.
// ASSUMPTION: no notification is created. An admin finds the lost book on the lost-books page.
export async function reportLoanLost({ loanId, userId, type, note }) {
  validateId(loanId, 'loan');
  if (type !== 'lost_by_borrower') throw new ValidationError('Invalid report type');

  const report = await withReportTransaction(async (session) => {
    const options = { session };
    const saved = await createLoanReport({ loanId, userId, type, note }, options);
    const closed = await closeActiveLoan(
      { loanId: saved.loanId, borrowerId: userId, returnedAt: new Date() },
      options,
    );
    if (!closed) throw new ConflictError('Loan is no longer active');
    if (!(await markLost(saved.bookId, options))) throw new ConflictError('Book is not on loan');
    return saved;
  });

  return publicLoanReport(report);
}

export async function reportMissingBook({ bookId, userId, type, role }) {
  validateId(bookId, 'book');
  const fields = reportFields({ userId, type }, [bookReportType]);

  const report = await withReportTransaction(async (session) => {
    const options = { session };
    const book = await findBook(bookId, options);
    if (!book || (book.status === 'lost' && role !== 'admin')) {
      throw new NotFoundError('Book not found');
    }
    if (book.status !== 'available') throw new ConflictError('Book is not available');
    if (await hasOpenBookReport({ bookId: book._id, type }, options)) {
      throw new ConflictError('Book already has an open report');
    }
    if (!(await markMissing(book._id, options))) throw new ConflictError('Book is not available');

    const saved = await create({ ...fields, bookId: book._id }, options);
    await notify(
      { audience: 'volunteer', type, referenceType: 'report', referenceId: saved._id, book },
      options,
    );
    return saved;
  });

  return {
    id: report._id.toString(),
    bookId: report.bookId.toString(),
    type: report.type,
    createdAt: report.createdAt,
  };
}

// FRI-03: a volunteer closes a "Find bogen" task. The report, the book and the task change together.
export async function resolveReport({ reportId, resolution }) {
  validateId(reportId, 'report');
  if (!resolutions.includes(resolution)) throw new ValidationError('Invalid resolution');
  const updateBook = resolution === 'found' ? markFound : markMissingBookLost;

  const report = await withReportTransaction(async (session) => {
    const options = { session };
    const closed = await closeOpenBookReport(reportId, resolution, options);
    if (!closed) {
      if (await findReport(reportId, options)) throw new ConflictError('Report cannot be resolved');
      throw new NotFoundError('Report not found');
    }
    if (!(await updateBook(closed.bookId, options))) {
      throw new ConflictError('Book is not reported missing');
    }
    await closeReportNotification(reportId, options);
    return closed;
  });

  return {
    id: report._id.toString(),
    bookId: report.bookId.toString(),
    type: report.type,
    resolution: report.resolution,
    closedAt: report.closedAt,
  };
}
