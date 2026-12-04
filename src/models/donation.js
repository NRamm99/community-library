import mongoose from 'mongoose';
import { User } from './user.js';

const donationStatuses = ['pending', 'approved', 'rejected'];

// A donation keeps its own copy of the book details. It only becomes a book when an admin
// approves it and chooses a shelf.
const donationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    author: { type: String, required: true, trim: true },
    genre: { type: String, required: true, trim: true },
    type: { type: String, required: true, enum: ['fiction', 'nonfiction'] },
    ageGroup: { type: String, required: true, trim: true },
    publicationYear: { type: Number, default: null },
    description: { type: String, trim: true, default: null },
    coverUrl: { type: String, trim: true, default: null },
    donor: { type: mongoose.Schema.Types.ObjectId, ref: User.modelName, required: true },
    status: { type: String, required: true, enum: donationStatuses, default: 'pending' },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { collection: 'donations', versionKey: false },
);

export const Donation = mongoose.model('Donation', donationSchema);
