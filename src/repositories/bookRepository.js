import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Book } from '../models/book.js';

function withShelf(query) {
  return query.select('-__v').populate('shelf', 'code genre').lean();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function create(fields, { session } = {}) {
  try {
    const book = new Book(fields);
    await book.save({ session });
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

export async function findTaskDetailsByIds(ids) {
  return Book.find({ _id: { $in: ids } })
    .select('author coverUrl')
    .lean();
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

export async function markMissing(id, { session } = {}) {
  const result = await Book.updateOne(
    { _id: id, status: 'available' },
    { $set: { status: 'reported_missing' } },
    { session },
  );
  return result.modifiedCount === 1;
}

async function updateLoanedBookStatus(id, status, { session } = {}) {
  const result = await Book.updateOne(
    { _id: id, status: 'on_loan' },
    { $set: { status } },
    { session },
  );
  return result.modifiedCount === 1;
}

export function markAvailable(id, options) {
  return updateLoanedBookStatus(id, 'available', options);
}

export function markNeedsReshelving(id, options) {
  return updateLoanedBookStatus(id, 'needs_reshelving', options);
}

export function markLost(id, options) {
  return updateLoanedBookStatus(id, 'lost', options);
}

export async function markReshelved(id, { session } = {}) {
  const result = await Book.updateOne(
    { _id: id, status: 'needs_reshelving' },
    { $set: { status: 'available' } },
    { session },
  );
  return result.modifiedCount === 1;
}

export function withBookTransaction(work) {
  return Book.db.transaction(work);
}

export async function markFound(id, { session } = {}) {
  const result = await Book.updateOne(
    { _id: id, status: 'reported_missing' },
    { $set: { status: 'available' } },
    { session },
  );
  return result.modifiedCount === 1;
}

export async function markMissingBookLost(id, { session } = {}) {
  const result = await Book.updateOne(
    { _id: id, status: 'reported_missing' },
    { $set: { status: 'lost' } },
    { session },
  );
  return result.modifiedCount === 1;
}

export async function findLost() {
  return withShelf(Book.find({ status: 'lost' }));
}

export async function findAll() {
  return withShelf(Book.find());
}

// $set changes only validated metadata, leaving status, shelf and concurrent loan changes intact.
export async function updateDetails(id, fields) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid book id');
  const changes = { $set: { ...fields } };
  // An unknown year is stored as an absent field; the schema only accepts whole numbers.
  if (fields.publicationYear === null) {
    delete changes.$set.publicationYear;
    changes.$unset = { publicationYear: '' };
  }
  return withShelf(
    Book.findByIdAndUpdate(id, changes, { returnDocument: 'after', runValidators: true }),
  );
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
