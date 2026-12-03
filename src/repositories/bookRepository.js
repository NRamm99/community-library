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

// The service has already checked the filters against the allowed values. Only plain
// strings are used here, so an object such as { $ne: null } can never become part of a query.
export async function findByStatuses(statuses, { genre, ageGroup, type } = {}) {
  const filter = { status: { $in: statuses } };
  for (const [field, value] of Object.entries({ genre, ageGroup, type })) {
    if (typeof value === 'string') filter[field] = value;
  }

  return Book.find(filter)
    .select('title author coverUrl status shelfId')
    .populate('shelf', 'code genre')
    .lean();
}
