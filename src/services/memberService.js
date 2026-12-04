import { NotFoundError } from '../errors/index.js';
import { findActiveByBorrower } from '../repositories/loanRepository.js';
import { findAll, findById } from '../repositories/userRepository.js';

// Only these fields leave the service, so a password hash or reset token is never returned.
function publicMember({ _id, name, email, role }) {
  return { id: _id.toString(), name, email, role };
}

function activeLoan({ _id, book, loanedAt }) {
  return {
    id: _id.toString(),
    bookId: book._id.toString(),
    title: book.title,
    author: book.author,
    loanedAt,
  };
}

export async function listMembers() {
  const users = await findAll();
  return users.map(publicMember);
}

// findById rejects an id that is not a valid ObjectId with a ValidationError (400).
export async function getMemberDetails(userId) {
  const user = await findById(userId);
  if (!user) throw new NotFoundError('Member not found');

  const loans = await findActiveByBorrower(user._id);
  return { ...publicMember(user), activeLoans: loans.map(activeLoan) };
}
