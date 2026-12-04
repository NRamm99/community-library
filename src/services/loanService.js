import { ConflictError, NotFoundError } from '../errors/index.js';
import { findById, markOnLoan } from '../repositories/bookRepository.js';
import { create, prepareLoans, withTransaction } from '../repositories/loanRepository.js';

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
