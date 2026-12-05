import mongoose from 'mongoose';
import { bookReportType, loanReportTypes, maxReportNoteLength } from '../domain/reportTypes.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { findById as findBook } from '../repositories/bookRepository.js';
import { findByIdForBorrower } from '../repositories/loanRepository.js';
import { create } from '../repositories/reportRepository.js';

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
