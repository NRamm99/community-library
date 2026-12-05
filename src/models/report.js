import mongoose from 'mongoose';
import { maxReportNoteLength, reportTypes } from '../domain/reportTypes.js';
import { Book } from './book.js';
import { Loan } from './loan.js';
import { User } from './user.js';

const reportSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, enum: reportTypes },
    bookId: { type: mongoose.Schema.Types.ObjectId, ref: Book.modelName, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: User.modelName, required: true },
    loanId: { type: mongoose.Schema.Types.ObjectId, ref: Loan.modelName, default: null },
    note: { type: String, trim: true, default: null, maxlength: maxReportNoteLength },
    createdAt: { type: Date, required: true, default: Date.now },
    closedAt: { type: Date, default: null },
    resolution: { type: String, trim: true, default: null },
  },
  { collection: 'reports', versionKey: false },
);

export const Report = mongoose.model('Report', reportSchema);
