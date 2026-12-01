import { listCatalogBooks } from '../services/bookService.js';

export async function listBooks(_req, res) {
  const books = await listCatalogBooks();
  res.set('Cache-Control', 'no-store').status(200).json(books);
}
