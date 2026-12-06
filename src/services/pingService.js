import mongoose from 'mongoose';
import { getPingAvailableFrom } from '../domain/pingTiming.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { findById } from '../repositories/bookRepository.js';
import { findActiveLoanForPing } from '../repositories/loanRepository.js';
import { savePing } from '../repositories/pingRepository.js';

export async function sendPing({ bookId, userId, role } = {}) {
  if (!mongoose.isObjectIdOrHexString(bookId)) throw new ValidationError('Invalid book id');
  if (!mongoose.isObjectIdOrHexString(userId)) throw new ValidationError('Invalid user id');

  const book = await findById(bookId);
  if (!book || (book.status === 'lost' && role !== 'admin')) {
    throw new NotFoundError('Book not found');
  }

  const loan = book.status === 'on_loan' ? await findActiveLoanForPing(book._id) : null;
  if (
    !loan ||
    new mongoose.Types.ObjectId(userId).equals(loan.borrower) ||
    Date.now() < getPingAvailableFrom(loan.loanedAt).getTime()
  ) {
    throw new ConflictError('Ping is not available for this book');
  }

  const { created, ping } = await savePing({ loan: loan._id, sender: userId });
  return { created, ping: { id: ping._id.toString(), createdAt: ping.createdAt } };
}
