import { ConflictError, NotFoundError } from '../errors/index.js';
import { findById, markOnLoan } from '../repositories/bookRepository.js';
import {
  create,
  findActiveByBorrower,
  prepareLoans,
  withTransaction,
} from '../repositories/loanRepository.js';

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

function myLoan({ _id, book, loanedAt }) {
  return {
    id: _id.toString(),
    bookId: book._id.toString(),
    title: book.title,
    author: book.author,
    coverUrl: book.coverUrl ?? null,
    loanedAt,
    shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
  };
}

// userId comes from the session, so a member can only ever see their own loans.
export async function listMyLoans(userId) {
  const loans = await findActiveByBorrower(userId);
  return loans.map(myLoan).sort((a, b) => b.loanedAt - a.loanedAt);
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
