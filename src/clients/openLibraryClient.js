import { ExternalServiceError } from '../errors/index.js';

const searchUrl = 'https://openlibrary.org/search.json';
const coverBaseUrl = 'https://covers.openlibrary.org/b/id/';
const fields = 'key,title,author_name,first_publish_year,cover_i';
const maxResults = 10;
const timeoutMs = 5000;
// A generic name that identifies the project without any personal details.
const userAgent = 'community-library-student-project';

function unavailable() {
  return new ExternalServiceError('Book search is currently unavailable');
}

async function fetchSearchResult(query) {
  const url = new URL(searchUrl);
  url.search = new URLSearchParams({ q: query, fields, limit: String(maxResults) }).toString();

  let response;
  try {
    response = await fetch(url.href, {
      headers: { Accept: 'application/json', 'User-Agent': userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw unavailable();
  }
  if (!response.ok) throw unavailable();

  let body;
  try {
    body = await response.json();
  } catch {
    throw unavailable();
  }
  if (!Array.isArray(body?.docs)) throw unavailable();
  return body.docs;
}

function firstAuthor(authorNames) {
  const [author] = Array.isArray(authorNames) ? authorNames : [];
  return typeof author === 'string' && author.trim() !== '' ? author.trim() : null;
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0 ? value : null;
}

// Open Library does not promise that every field is there, so each one is optional.
function toBook(doc) {
  if (typeof doc?.title !== 'string' || doc.title.trim() === '') return null;

  const coverId = positiveInteger(doc.cover_i);
  return {
    title: doc.title.trim(),
    author: firstAuthor(doc.author_name),
    publicationYear: positiveInteger(doc.first_publish_year),
    coverUrl: coverId === null ? null : `${coverBaseUrl}${coverId}-M.jpg`,
  };
}

export async function searchBooks(query) {
  const docs = await fetchSearchResult(query);
  return docs.map(toBook).filter(Boolean).slice(0, maxResults);
}
