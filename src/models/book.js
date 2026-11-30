import mongoose from 'mongoose';
import { Shelf } from './shelf.js';

const bookStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing', 'lost'];

const bookSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    author: { type: String, required: true, trim: true },
    genre: { type: String, required: true, trim: true },
    type: { type: String, required: true, enum: ['fiction', 'nonfiction'] },
    ageGroup: { type: String, required: true, trim: true },
    publicationYear: {
      type: Number,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Publication year must be a whole year' },
    },
    description: { type: String, trim: true },
    coverUrl: { type: String, trim: true },
    shelfId: { type: mongoose.Schema.Types.ObjectId, ref: Shelf.modelName, default: null },
    status: { type: String, required: true, enum: bookStatuses },
  },
  { collection: 'books' },
);

bookSchema.virtual('shelf', {
  ref: Shelf.modelName,
  localField: 'shelfId',
  foreignField: '_id',
  justOne: true,
});

export const Book = mongoose.model('Book', bookSchema);
