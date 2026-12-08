import { Report } from '../models/report.js';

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
