import { NotFoundError, ValidationError } from '../errors/index.js';
import { loanReportTypes } from '../domain/reportTypes.js';
import { findIncidents } from '../repositories/reportRepository.js';
import { findById } from '../repositories/userRepository.js';

// Only plain strings from the list are accepted, so a query such as type[$ne]=x never reaches the database.
function readType(type) {
  if (type === undefined) return undefined;
  if (typeof type !== 'string' || !loanReportTypes.includes(type)) {
    throw new ValidationError('Invalid report type');
  }
  return type;
}

function publicIncident({ _id, type, createdAt, note, userId, bookId }) {
  return {
    id: _id.toString(),
    type,
    createdAt,
    note,
    member: userId ? { id: userId._id.toString(), name: userId.name } : null,
    book: bookId ? { id: bookId._id.toString(), title: bookId.title, author: bookId.author } : null,
  };
}

export async function listIncidents({ type }) {
  const incidents = await findIncidents({ type: readType(type) });
  return incidents.map(publicIncident);
}

// findById rejects an id that is not a valid ObjectId with a ValidationError (400).
export async function listMemberIncidents({ userId, type }) {
  const filterType = readType(type);
  const member = await findById(userId);
  if (!member) throw new NotFoundError('Member not found');

  const incidents = await findIncidents({ type: filterType, userId: member._id });
  return incidents.map(publicIncident);
}
