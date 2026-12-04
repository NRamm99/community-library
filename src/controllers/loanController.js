import { borrowBook as borrow } from '../services/loanService.js';

export async function borrowBook(req, res) {
  const loan = await borrow({
    bookId: req.params.bookId,
    userId: req.user.id,
    role: req.user.role,
  });
  res.status(201).json(loan);
}
