import { Notification } from '../models/notification.js';

export async function create(fields, { session } = {}) {
  const notification = new Notification(fields);
  await notification.save({ session });
  return notification.toObject();
}

export async function list({ audiences, status }) {
  return Notification.find({
    audience: { $in: audiences },
    handledAt: status === 'handled' ? { $ne: null } : null,
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
}

export async function markHandled({ id, audiences }, { session } = {}) {
  return Notification.findOneAndUpdate(
    { _id: id, audience: { $in: audiences }, handledAt: null },
    { $currentDate: { handledAt: true } },
    { returnDocument: 'after', session },
  ).lean();
}

export async function findById({ id, audiences }, { session } = {}) {
  return Notification.findOne({ _id: id, audience: { $in: audiences } }, null, { session }).lean();
}

export async function markHandledByReference(
  { audience, type, referenceType, referenceId },
  { session } = {},
) {
  await Notification.updateMany(
    { audience, type, referenceType, referenceId, handledAt: null },
    { $currentDate: { handledAt: true } },
    { session },
  );
}
