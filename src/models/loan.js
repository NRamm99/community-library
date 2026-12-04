import mongoose from 'mongoose';
import { Book } from './book.js';
import { User } from './user.js';

const loanSchema = new mongoose.Schema(
  {
    book: { type: mongoose.Schema.Types.ObjectId, ref: Book.modelName, required: true },
    borrower: { type: mongoose.Schema.Types.ObjectId, ref: User.modelName, required: true },
    loanedAt: { type: Date, required: true, default: Date.now },
    returnedAt: { type: Date, default: null },
    active: { type: Boolean, required: true, default: true },
  },
  { collection: 'loans', versionKey: false },
);

// A book can never have more than one active loan.
loanSchema.index({ book: 1 }, { unique: true, partialFilterExpression: { active: true } });

export const Loan = mongoose.model('Loan', loanSchema);
