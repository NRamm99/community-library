import { NotFoundError, ValidationError } from '../errors/index.js';
import { findAll, findLost, updateDetails } from '../repositories/bookRepository.js';
import { findLossReports } from '../repositories/reportRepository.js';
import { bookDetails } from './bookData.js';
import { ageGroups, bookTypes, genres } from './bookOptions.js';

// Status and shelf changes have separate workflows.
const editableFields = [
  'title',
  'author',
  'genre',
  'type',
  'ageGroup',
  'publicationYear',
  'description',
  'coverUrl',
];
const allowedValues = { genre: genres, type: bookTypes, ageGroup: ageGroups };
const maxLengths = { title: 200, author: 200, description: 2000, coverUrl: 500 };

function readYear(value) {
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > new Date().getFullYear()) {
    throw new ValidationError(
      'publicationYear must be a whole year between 1 and the current year',
    );
  }
  return value;
}

function readText(field, value) {
  if (field === 'description' && value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text`);
  const text = value.trim();
  if (field !== 'description' && text === '') {
    throw new ValidationError(`${field} must not be empty`);
  }
  if (allowedValues[field] && !allowedValues[field].includes(text)) {
    throw new ValidationError(`Unknown ${field}`);
  }
  if (maxLengths[field] && text.length > maxLengths[field]) {
    throw new ValidationError(`${field} must not exceed ${maxLengths[field]} characters`);
  }
  return field === 'description' && text === '' ? null : text;
}

// ASSUMPTION: a cover can be replaced but not removed, so null is rejected.
function readCoverUrl(value) {
  if (typeof value !== 'string') throw new ValidationError('coverUrl must be text');
  const coverUrl = value.trim();
  if (coverUrl.length > maxLengths.coverUrl) {
    throw new ValidationError(`coverUrl must not exceed ${maxLengths.coverUrl} characters`);
  }
  if (!URL.canParse(coverUrl) || new URL(coverUrl).protocol !== 'https:') {
    throw new ValidationError('coverUrl must be an https URL');
  }
  return coverUrl;
}

function readChanges(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError('Invalid book data');
  }
  const keys = Object.keys(input);
  if (keys.length === 0) throw new ValidationError('Provide at least one book field');
  if (keys.some((field) => !editableFields.includes(field))) {
    throw new ValidationError('Only editable book fields may be changed');
  }
  const changes = {};
  for (const field of keys) {
    if (field === 'publicationYear') changes[field] = readYear(input[field]);
    else if (field === 'coverUrl') changes[field] = readCoverUrl(input[field]);
    else changes[field] = readText(field, input[field]);
  }
  return changes;
}

export async function listAdminBooks() {
  return (await findAll()).map(bookDetails);
}

export async function updateBook({ bookId, input }) {
  const changes = readChanges(input);
  const book = await updateDetails(bookId, changes);
  if (!book) throw new NotFoundError('Book not found');
  return bookDetails(book);
}

// A borrower's report is dated when it was made, a volunteer's when the task was closed.
function lossOf({ type, createdAt, closedAt }) {
  return type === 'lost_by_borrower'
    ? { reason: 'lost_by_borrower', lostAt: createdAt }
    : { reason: 'not_found', lostAt: closedAt };
}

function newestLoss(reports) {
  return reports.map(lossOf).sort((a, b) => b.lostAt - a.lostAt)[0] ?? null;
}

// Only the listed fields are returned, so the borrower, the reporter and any notes stay private.
// ASSUMPTION: a lost book without a report is still listed, with an unknown reason and date.
export async function listLostBooks() {
  const books = await findLost();
  if (books.length === 0) return [];

  const reports = await findLossReports(books.map(({ _id }) => _id));
  const reportsByBook = Map.groupBy(reports, ({ bookId }) => bookId.toString());

  return books
    .map((book) => {
      const loss = newestLoss(reportsByBook.get(book._id.toString()) ?? []);
      return {
        id: book._id.toString(),
        title: book.title,
        author: book.author,
        shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
        lostAt: loss?.lostAt ?? null,
        reason: loss?.reason ?? null,
      };
    })
    .sort((a, b) => (b.lostAt?.getTime() ?? -Infinity) - (a.lostAt?.getTime() ?? -Infinity));
}
