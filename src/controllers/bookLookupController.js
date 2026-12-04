import { lookupBooks } from '../services/bookLookupService.js';

export async function lookup(req, res) {
  const books = await lookupBooks(req.query.q);
  res.set('Cache-Control', 'no-store').status(200).json(books);
}
