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

// Runs work(session) in one transaction. Mongoose retries it after a write conflict.
export function withTransaction(work) {
  return Loan.db.transaction(work);
}
