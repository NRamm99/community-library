import { Report } from '../models/report.js';

export async function create(fields, { session } = {}) {
  const report = new Report(fields);
  await report.save({ session });
  return report.toObject();
}
