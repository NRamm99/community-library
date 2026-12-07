import { ConflictError } from '../errors/index.js';
import { Loan } from '../models/loan.js';

// The unique index on active loans must exist before a transaction uses the collection,
// because MongoDB cannot build an index inside a transaction.
export async function prepareLoans() {
  await Loan.init();
}

export async function create(fields, { session } = {}) {
  try {
    const loan = new Loan(fields);
    await loan.save({ session });
    return loan.toObject();
  } catch (error) {
    if (error.code === 11000) throw new ConflictError('Book is not available');
    throw error;
  }
}

// The borrower id comes from a user that has already been looked up, never from raw input.
export async function findActiveByBorrower(borrowerId) {
  return Loan.find({ borrower: borrowerId, active: true })
    .sort({ loanedAt: 1, _id: 1 })
    .populate({
      path: 'book',
      select: 'title author coverUrl shelfId',
      populate: { path: 'shelf', select: 'code genre' },
    })
    .lean();
}

export async function findByIdForBorrower({ loanId, borrowerId }, { session } = {}) {
  return Loan.findOne({ _id: loanId, borrower: borrowerId }, 'book active', { session }).lean();
}

export async function closeActiveLoan({ loanId, borrowerId, returnedAt }, { session } = {}) {
  return Loan.findOneAndUpdate(
    { _id: loanId, borrower: borrowerId, active: true },
    { $set: { active: false, returnedAt } },
    { session, returnDocument: 'after' },
  ).lean();
}

export async function findActiveLoanDateByBook(bookId) {
  const loan = await Loan.findOne({ book: bookId, active: true }).select('loanedAt -_id').lean();
  return loan?.loanedAt;
}

export async function findActiveLoanForPing(bookId) {
  return Loan.findOne({ book: bookId, active: true }).select('borrower loanedAt').lean();
}

function withBookAndBorrower(query) {
  return query.populate('book', 'title author').populate('borrower', 'name').lean();
}

export async function findActiveForAdmin() {
  return withBookAndBorrower(Loan.find({ active: true }).sort({ loanedAt: 1, _id: 1 }));
}

export async function findByIdForAdmin(id) {
  return withBookAndBorrower(Loan.findById(id));
}

// Admin only: the borrower's e-mail is included so the admin can make contact.
export async function findActiveLoanedBeforeForAdmin(loanedBefore) {
  return Loan.find({ active: true, loanedAt: { $lte: loanedBefore } })
    .sort({ loanedAt: 1, _id: 1 })
    .populate('book', 'title author')
    .populate('borrower', 'name email')
    .lean();
}

// Runs work(session) in one transaction. Mongoose retries it after a write conflict.
export function withTransaction(work) {
  return Loan.db.transaction(work);
}
