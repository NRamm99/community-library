import { searchBooks } from '../clients/openLibraryClient.js';
import { ValidationError } from '../errors/index.js';

const minQueryLength = 2;
const maxQueryLength = 100;

export async function lookupBooks(query) {
  if (typeof query !== 'string') throw new ValidationError('Query q is required');

  const trimmed = query.trim();
  if (trimmed.length < minQueryLength) {
    throw new ValidationError(`Query q must be at least ${minQueryLength} characters`);
  }
  if (trimmed.length > maxQueryLength) {
    throw new ValidationError(`Query q must not exceed ${maxQueryLength} characters`);
  }

  return searchBooks(trimmed);
}
