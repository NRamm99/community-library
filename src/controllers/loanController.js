import { borrowBook as borrow, listMyLoans as listLoansOf } from '../services/loanService.js';

export async function borrowBook(req, res) {
  const loan = await borrow({
    bookId: req.params.bookId,
    userId: req.user.id,
    role: req.user.role,
  });
  res.status(201).json(loan);
}

export async function listMyLoans(req, res) {
  const loans = await listLoansOf(req.user.id);
  res.set('Cache-Control', 'no-store').status(200).json(loans);
}
