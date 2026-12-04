import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Book } from '../models/book.js';

function withShelf(query) {
  return query.select('-__v').populate('shelf', 'code genre').lean();
}

export async function create(fields) {
  try {
    const book = await Book.create(fields);
    return book.toObject({ versionKey: false });
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      throw new ValidationError('Invalid book data');
    }
    throw error;
  }
}

export async function findById(id) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid book id');
  return withShelf(Book.findById(id));
}

export async function findAll() {
  return withShelf(Book.find());
}

export async function findByStatuses(statuses) {
  return Book.find({ status: { $in: statuses } })
    .select('title author coverUrl status shelfId')
    .populate('shelf', 'code genre')
    .lean();
}
