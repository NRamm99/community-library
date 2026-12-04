import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Book } from '../models/book.js';

function withShelf(query) {
  return query.select('-__v').populate('shelf', 'code genre').lean();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

export async function findById(id, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid book id');
  return withShelf(Book.findById(id, null, { session }));
}

// Only an available book is changed, so a book that is already on loan stays untouched.
export async function markOnLoan(id, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid book id');
  return Book.findOneAndUpdate(
    { _id: id, status: 'available' },
    { $set: { status: 'on_loan' } },
    { session, returnDocument: 'after' },
  ).lean();
}

export async function findAll() {
  return withShelf(Book.find());
}

// The service has already checked the filters against the allowed values. Only plain
// strings are used here, so an object such as { $ne: null } can never become part of a query.
export async function findByStatuses(statuses, { genre, ageGroup, type, search } = {}) {
  const filter = { status: { $in: statuses } };
  for (const [field, value] of Object.entries({ genre, ageGroup, type })) {
    if (typeof value === 'string') filter[field] = value;
  }
  if (typeof search === 'string' && search !== '') {
    // The text is escaped first, so characters such as .* are matched as plain text.
    const text = new RegExp(escapeRegExp(search), 'i');
    filter.$or = [{ title: text }, { author: text }];
  }

  return Book.find(filter)
    .select('title author coverUrl status shelfId')
    .populate('shelf', 'code genre')
    .lean();
}
