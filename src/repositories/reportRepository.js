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

export function withReportTransaction(work) {
  return Report.db.transaction(work);
}
