import {
  borrowBook as borrow,
  listMyLoans as listLoansOf,
  returnLoan as returnOwnLoan,
} from '../services/loanService.js';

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

export async function returnLoan(req, res) {
  const loan = await returnOwnLoan({
    loanId: req.params.loanId,
    userId: req.user.id,
    placement: req.body?.placement,
  });
  res.status(200).json(loan);
}
