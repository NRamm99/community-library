import { reportMissingBook } from '../services/reportService.js';

export async function createBookReport(req, res) {
  const report = await reportMissingBook({
    bookId: req.params.bookId,
    type: req.body?.type,
    userId: req.user.id,
    role: req.user.role,
  });
  res.status(201).json(report);
}
