import { NotFoundError, ValidationError } from '../errors/index.js';
import { findById, findByStatuses } from '../repositories/bookRepository.js';
import { findActiveLoanDateByBook } from '../repositories/loanRepository.js';
import { ageGroups, bookTypes, genres } from './bookOptions.js';

const catalogStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing'];
const staffRoles = ['volunteer', 'admin'];
const maxSearchLength = 100;
const PING_WAIT_DAYS = 30;
const millisecondsPerDay = 24 * 60 * 60 * 1000;

// The values a filter may have. A bookType filter is stored in the type field of a book.
const allowedFilters = { genre: genres, ageGroup: ageGroups, bookType: bookTypes };
const storedField = { genre: 'genre', ageGroup: 'ageGroup', bookType: 'type' };

// An empty value means "no filter". Anything else must be one of the allowed strings.
function readFilter(query, name, allowedValues) {
  const value = query[name];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !allowedValues.includes(value)) {
    throw new ValidationError(`Unknown ${name}`);
  }
  return value;
}

function readStatuses(query, role) {
  const status = readFilter(query, 'status', catalogStatuses);
  if (status === undefined) return catalogStatuses;
  if (status === 'reported_missing' && !staffRoles.includes(role)) {
    throw new ValidationError('Unknown status');
  }
  return [status];
}

// Empty text means "no search". The text must be a single string of at most 100 characters.
function readSearch(query) {
  const { q } = query;
  if (q === undefined) return undefined;
  if (typeof q !== 'string' || q.length > maxSearchLength) {
    throw new ValidationError('Invalid search text');
  }
  return q.trim() || undefined;
}

function readFilters(query) {
  const filters = {};
  const search = readSearch(query);
  if (search !== undefined) filters.search = search;
  for (const [name, allowedValues] of Object.entries(allowedFilters)) {
    const value = readFilter(query, name, allowedValues);
    if (value !== undefined) filters[storedField[name]] = value;
  }
  return filters;
}

export async function listCatalogBooks({ query = {}, role } = {}) {
  const statuses = readStatuses(query, role);
  const filters = readFilters(query);

  const books = await findByStatuses(statuses, filters);
  return books.map(({ _id, title, author, coverUrl, status, shelf }) => ({
    id: _id.toString(),
    title,
    author,
    coverUrl: coverUrl ?? null,
    status,
    shelf: shelf ? { code: shelf.code, genre: shelf.genre } : null,
  }));
}

// A lost book only exists for an admin. Everyone else gets the same answer as for an unknown id.
export async function getBook({ bookId, role } = {}) {
  const book = await findById(bookId);
  if (!book || (book.status === 'lost' && role !== 'admin')) {
    throw new NotFoundError('Book not found');
  }

  const details = {
    id: book._id.toString(),
    title: book.title,
    author: book.author,
    genre: book.genre,
    type: book.type,
    ageGroup: book.ageGroup,
    publicationYear: book.publicationYear ?? null,
    description: book.description ?? null,
    coverUrl: book.coverUrl ?? null,
    status: book.status,
    shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
  };

  if (book.status !== 'on_loan') return details;
  const loanedAt = await findActiveLoanDateByBook(book._id);
  if (!loanedAt) return details;

  const pingAvailableFrom = new Date(loanedAt.getTime() + PING_WAIT_DAYS * millisecondsPerDay);
  return {
    ...details,
    canPing: Date.now() >= pingAvailableFrom.getTime(),
    pingAvailableFrom: pingAvailableFrom.toISOString(),
  };
}
