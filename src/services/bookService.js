import { findByStatuses } from '../repositories/bookRepository.js';

const catalogStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing'];

export async function listCatalogBooks() {
  const books = await findByStatuses(catalogStatuses);
  return books.map(({ _id, title, author, coverUrl, status }) => ({
    id: _id.toString(),
    title,
    author,
    coverUrl: coverUrl ?? null,
    status,
  }));
}
