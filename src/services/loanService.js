import mongoose from 'mongoose';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import {
  findById,
  markAvailable,
  markNeedsReshelving,
  markOnLoan,
} from '../repositories/bookRepository.js';
import {
  closeActiveLoan,
  create,
  findActiveByBorrower,
  findByIdForBorrower,
  prepareLoans,
  withTransaction,
} from '../repositories/loanRepository.js';
import { countByLoan } from '../repositories/pingRepository.js';
import { create as notify } from './notificationService.js';

// The borrower is left out, so a loan can be returned without revealing who borrowed the book.
function publicLoan(loan) {
  return {
    id: loan._id.toString(),
    bookId: loan.book.toString(),
    loanedAt: loan.loanedAt,
    returnedAt: loan.returnedAt,
    active: loan.active,
  };
}

// pingCount tells the borrower how many members are waiting, never who they are.
function myLoan({ _id, book, loanedAt }, pingCount) {
  return {
    id: _id.toString(),
    bookId: book._id.toString(),
    title: book.title,
    author: book.author,
    coverUrl: book.coverUrl ?? null,
    loanedAt,
    shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
    pingCount,
  };
}

// userId comes from the session, so a member can only ever see their own loans.
export async function listMyLoans(userId) {
  const loans = await findActiveByBorrower(userId);
  // Pings belong to one loan, so pings from an earlier loan of the same book are not counted.
  const pingCounts = await countByLoan(loans.map(({ _id }) => _id));
  return loans
    .map((loan) => myLoan(loan, pingCounts.get(loan._id.toString()) ?? 0))
    .sort((a, b) => b.loanedAt - a.loanedAt);
}

export async function borrowBook({ bookId, userId, role }) {
  await prepareLoans();
  const loan = await withTransaction(async (session) => {
    const book = await markOnLoan(bookId, { session });
    if (!book) return null;
    return create({ book: book._id, borrower: userId }, { session });
  });
  if (loan) return publicLoan(loan);

  const book = await findById(bookId);
  if (!book || (book.status === 'lost' && role !== 'admin')) {
    throw new NotFoundError('Book not found');
  }
  throw new ConflictError('Book is not available');
}

// The task points at the book only, so the volunteer never learns who returned it.
async function createReshelvingTask(bookId, { session }) {
  const book = await findById(bookId, { session });
  await notify(
    {
      audience: 'volunteer',
      type: 'needs_reshelving',
      referenceType: 'book',
      referenceId: bookId,
      book: {
        title: book.title,
        shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
      },
    },
    { session },
  );
}

export async function returnLoan({ loanId, userId, placement }) {
  if (!mongoose.isObjectIdOrHexString(loanId)) throw new ValidationError('Invalid loan id');
  if (placement !== undefined && placement !== 'unknown') {
    throw new ValidationError('Invalid placement');
  }
  const markReturnedBook = placement === 'unknown' ? markNeedsReshelving : markAvailable;

  const loan = await withTransaction(async (session) => {
    const lookup = { loanId, borrowerId: userId };
    const currentLoan = await findByIdForBorrower(lookup, { session });
    if (!currentLoan) throw new NotFoundError('Loan not found');
    if (!currentLoan.active) throw new ConflictError('Loan already returned');

    const closedLoan = await closeActiveLoan({ ...lookup, returnedAt: new Date() }, { session });
    if (!closedLoan) throw new ConflictError('Loan already returned');
    if (!(await markReturnedBook(closedLoan.book, { session }))) {
      throw new ConflictError('Book is not on loan');
    }
    if (placement === 'unknown') await createReshelvingTask(closedLoan.book, { session });
    return closedLoan;
  });
  return publicLoan(loan);
}
