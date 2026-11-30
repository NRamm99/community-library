import mongoose from 'mongoose';

const shelfSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    genre: { type: String, required: true, trim: true },
  },
  { collection: 'shelves' },
);

export const Shelf = mongoose.model('Shelf', shelfSchema);
