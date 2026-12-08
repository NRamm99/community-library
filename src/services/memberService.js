import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { findActiveByBorrower } from '../repositories/loanRepository.js';
import { countBorrowerIncidents } from '../repositories/reportRepository.js';
import { findAll, findById, updateRole } from '../repositories/userRepository.js';

const memberRoles = ['user', 'volunteer', 'admin'];

// Only these fields leave the service, so a password hash or reset token is never returned.
function publicMember({ _id, name, email, role, isGlobalAdmin }) {
  return { id: _id.toString(), name, email, role, isGlobalAdmin: isGlobalAdmin === true };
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
  const [users, incidentCounts] = await Promise.all([findAll(), countBorrowerIncidents()]);
  return users.map((user) => ({
    ...publicMember(user),
    incidentCount: incidentCounts.get(user._id.toString()) ?? 0,
  }));
}

// findById rejects an id that is not a valid ObjectId with a ValidationError (400).
export async function getMemberDetails(userId) {
  const user = await findById(userId);
  if (!user) throw new NotFoundError('Member not found');

  const loans = await findActiveByBorrower(user._id);
  return { ...publicMember(user), activeLoans: loans.map(activeLoan) };
}

// The new role is read by requireAuth on the member's next request, so no new login is needed.
export async function changeMemberRole({ userId, role, actorId }) {
  if (typeof role !== 'string' || !memberRoles.includes(role)) {
    throw new ValidationError('Invalid role');
  }

  const user = await findById(userId);
  if (!user) throw new NotFoundError('Member not found');
  // ASSUMPTION: every request that targets the global admin is refused, even for the same role.
  if (user.isGlobalAdmin) throw new ConflictError('The global admin role cannot be changed');
  // An admin who demotes themselves would lock themselves out of the administration page.
  if (user._id.toString() === actorId) {
    throw new ConflictError('You cannot change your own role');
  }

  return publicMember(await updateRole(user._id, role));
}
