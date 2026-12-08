import { reshelveBook } from '../services/reshelveService.js';

export async function reshelve(req, res) {
  const book = await reshelveBook({ bookId: req.params.bookId });
  res.status(200).json(book);
}
