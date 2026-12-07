import mongoose from 'mongoose';
import { NotFoundError, ValidationError } from '../errors/index.js';
import {
  findActiveForAdmin,
  findActiveLoanedBeforeForAdmin,
  findByIdForAdmin,
} from '../repositories/loanRepository.js';
import { countByLoan } from '../repositories/pingRepository.js';

const millisecondsPerDay = 24 * 60 * 60 * 1000;
// The customer approved 120 days (about four months) as the default follow-up limit.
const defaultFollowUpDays = 120;
// Keep in step with max on the days field in src/views/administration.html.
const maxFollowUpDays = 3650;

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

// minDays comes straight from the query string, so only a plain string of digits is accepted.
function readMinDays(minDays) {
  if (minDays === undefined) return defaultFollowUpDays;
  const days = typeof minDays === 'string' && /^\d+$/.test(minDays) ? Number(minDays) : NaN;
  if (!(days >= 1 && days <= maxFollowUpDays)) {
    throw new ValidationError(`minDays must be a whole number from 1 to ${maxFollowUpDays}`);
  }
  return days;
}

function followUpLoan(loan, pingCount, now) {
  const { borrower } = loan;
  return {
    ...loanSummary(loan),
    borrower: borrower
      ? { id: borrower._id.toString(), name: borrower.name, email: borrower.email }
      : null,
    days: Math.floor((now.getTime() - loan.loanedAt.getTime()) / millisecondsPerDay),
    pingCount,
  };
}

// Active loans that have lasted at least minDays and that other members have pinged.
// Nothing is sent to the borrower: the admin decides whether to make contact.
export async function listFollowUpLoans(minDays, now = new Date()) {
  const days = readMinDays(minDays);
  const loans = await findActiveLoanedBeforeForAdmin(
    new Date(now.getTime() - days * millisecondsPerDay),
  );
  const pingCounts = await countByLoan(loans.map(({ _id }) => _id));

  return loans
    .filter(({ _id }) => pingCounts.has(_id.toString()))
    .map((loan) => followUpLoan(loan, pingCounts.get(loan._id.toString()), now));
}
