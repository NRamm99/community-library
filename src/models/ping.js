import mongoose from 'mongoose';
import { Loan } from './loan.js';
import { User } from './user.js';

const pingSchema = new mongoose.Schema(
  {
    loan: { type: mongoose.Schema.Types.ObjectId, ref: Loan.modelName, required: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: User.modelName, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { collection: 'pings', versionKey: false },
);

pingSchema.index({ loan: 1, sender: 1 }, { unique: true });

export const Ping = mongoose.model('Ping', pingSchema);
