import { Report } from '../models/report.js';
import { loanReportTypes } from '../domain/reportTypes.js';

export async function create(fields, { session } = {}) {
  const report = new Report(fields);
  await report.save({ session });
  return report.toObject();
}

export async function findBookLinksByIds(ids) {
  return Report.find({ _id: { $in: ids } })
    .select('bookId')
    .lean();
}

export async function hasOpenBookReport({ bookId, type }, { session } = {}) {
  const report = await Report.exists({ bookId, type, closedAt: null }).session(session);
  return report !== null;
}

export async function findById(id, { session } = {}) {
  return Report.findById(id, null, { session }).lean();
}

// Only an open not_on_shelf report can be closed, so a second request changes nothing.
export async function closeOpenBookReport(id, resolution, { session } = {}) {
  return Report.findOneAndUpdate(
    { _id: id, type: 'not_on_shelf', closedAt: null },
    { $set: { closedAt: new Date(), resolution } },
    { session, returnDocument: 'after' },
  ).lean();
}

// The reports that made a book lost: the borrower said so, or a volunteer could not find it.
export async function findLossReports(bookIds) {
  return Report.find({
    bookId: { $in: bookIds },
    $or: [{ type: 'lost_by_borrower' }, { type: 'not_on_shelf', resolution: 'lost' }],
  })
    .select('bookId type createdAt closedAt')
    .lean();
}

export function withReportTransaction(work) {
  return Report.db.transaction(work);
}

// The service has already checked the type and the member id, so only plain values are used here.
// Reports whose member or book is gone are kept, with null where the name would be.
export async function findIncidents({ type, userId } = {}) {
  const filter = { loanId: { $ne: null }, type: { $in: loanReportTypes } };
  if (typeof type === 'string') filter.type = type;
  if (userId) filter.userId = userId;

  return Report.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .populate('userId', 'name')
    .populate('bookId', 'title author')
    .lean();
}

// The incidents that count against a borrower: the book was lost or damaged by them.
export async function countBorrowerIncidents() {
  const counts = await Report.aggregate([
    { $match: { type: { $in: ['lost_by_borrower', 'damaged_by_borrower'] } } },
    { $group: { _id: '$userId', count: { $sum: 1 } } },
  ]);
  return new Map(counts.map(({ _id, count }) => [_id.toString(), count]));
}
