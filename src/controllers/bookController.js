import { getBook, listCatalogBooks } from '../services/bookService.js';

export async function listBooks(req, res) {
  const books = await listCatalogBooks({ query: req.query, role: req.user.role });
  res.set('Cache-Control', 'no-store').status(200).json(books);
}

export async function showBook(req, res) {
  const book = await getBook({ bookId: req.params.bookId, role: req.user.role });
  res.set('Cache-Control', 'no-store').status(200).json(book);
}
