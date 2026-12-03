import { ValidationError } from '../errors/index.js';
import { findByStatuses } from '../repositories/bookRepository.js';

const catalogStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing'];
const staffRoles = ['volunteer', 'admin'];

// The values a filter may have. A bookType filter is stored in the type field of a book.
const allowedFilters = {
  genre: ['Billedbog', 'Krimi', 'Mad', 'Natur', 'Roman'],
  ageGroup: ['Børn', 'Unge', 'Voksne'],
  bookType: ['fiction', 'nonfiction'],
};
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

function readFilters(query) {
  const filters = {};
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
