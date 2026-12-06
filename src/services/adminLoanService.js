import mongoose from 'mongoose';
import { NotFoundError, ValidationError } from '../errors/index.js';
import { findActiveForAdmin, findByIdForAdmin } from '../repositories/loanRepository.js';

function loanSummary({ _id, book, borrower, loanedAt }) {
  return {
    id: _id.toString(),
    book: book ? { id: book._id.toString(), title: book.title, author: book.author } : null,
    borrower: borrower ? { id: borrower._id.toString(), name: borrower.name } : null,
    loanedAt,
  };
}

export async function listAdminLoans() {
  const loans = await findActiveForAdmin();
  return loans.map(loanSummary);
}

export async function getAdminLoan(loanId) {
  if (!mongoose.isObjectIdOrHexString(loanId)) throw new ValidationError('Invalid loan id');
  const loan = await findByIdForAdmin(loanId);
  if (!loan) throw new NotFoundError('Loan not found');
  return { ...loanSummary(loan), active: loan.active, returnedAt: loan.returnedAt ?? null };
}
