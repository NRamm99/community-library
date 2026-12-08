import mongoose from 'mongoose';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors/index.js';
import { findTaskDetailsByIds } from '../repositories/bookRepository.js';
import * as notificationRepository from '../repositories/notificationRepository.js';
import { findBookLinksByIds } from '../repositories/reportRepository.js';

const donationNotification = { audience: 'admin', type: 'new_donation', referenceType: 'donation' };

function allowedAudiences(role) {
  if (role === 'admin') return ['volunteer', 'admin'];
  if (role === 'volunteer') return ['volunteer'];
  throw new ForbiddenError('Insufficient permissions');
}

function requiredText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${field} is required`);
  }
  return value.trim();
}

function publicNotification({
  _id,
  audience,
  type,
  referenceType,
  referenceId,
  book,
  createdAt,
  handledAt,
}) {
  const { title, shelf } = book;
  return {
    id: _id.toString(),
    audience,
    type,
    referenceType,
    referenceId: referenceId.toString(),
    book: { title, shelf: shelf ? { code: shelf.code, genre: shelf.genre } : null },
    createdAt,
    handledAt,
  };
}

// Keep the notification's snapshot and read only book metadata from its reference.
async function volunteerTasks(notifications) {
  const reportIds = notifications
    .filter(({ referenceType }) => referenceType === 'report')
    .map(({ referenceId }) => referenceId);
  const reports = reportIds.length > 0 ? await findBookLinksByIds(reportIds) : [];
  const bookIdsByReport = new Map(reports.map(({ _id, bookId }) => [_id.toString(), bookId]));
  const bookIds = notifications.map(({ referenceType, referenceId }) => {
    if (referenceType === 'book') return referenceId;
    if (referenceType === 'report') return bookIdsByReport.get(referenceId.toString());
    return undefined;
  });
  const uniqueBookIds = [...new Set(bookIds.filter(Boolean).map(String))];
  const books = uniqueBookIds.length > 0 ? await findTaskDetailsByIds(uniqueBookIds) : [];
  const booksById = new Map(books.map((book) => [book._id.toString(), book]));

  return notifications.map((notification, index) => {
    const task = publicNotification(notification);
    const book = booksById.get(bookIds[index]?.toString());
    return {
      ...task,
      book: { ...task.book, author: book?.author ?? null, coverUrl: book?.coverUrl ?? null },
    };
  });
}

export async function create(input, { session } = {}) {
  const { audience, type, referenceType, referenceId, book } = input ?? {};
  if (audience !== 'volunteer' && audience !== 'admin') {
    throw new ValidationError('Invalid notification audience');
  }
  if (!['book', 'report', 'donation'].includes(referenceType)) {
    throw new ValidationError('Invalid notification reference type');
  }
  if (!mongoose.isObjectIdOrHexString(referenceId)) {
    throw new ValidationError('Invalid notification reference id');
  }

  const shelf = book?.shelf;
  const fields = {
    audience,
    type: requiredText(type, 'Notification type'),
    referenceType,
    referenceId,
    book: {
      title: requiredText(book?.title, 'Book title'),
      shelf:
        shelf == null
          ? null
          : {
              code: requiredText(shelf.code, 'Shelf code'),
              genre: requiredText(shelf.genre, 'Shelf genre'),
            },
    },
  };
  return publicNotification(await notificationRepository.create(fields, { session }));
}

export async function list({ role, status = 'open', view }) {
  const audiences = allowedAudiences(role);
  if (status !== 'open' && status !== 'handled') {
    throw new ValidationError('Invalid notification status');
  }

  if (view !== undefined && view !== 'volunteer-tasks') {
    throw new ValidationError('Invalid notification view');
  }
  const isVolunteerView = view === 'volunteer-tasks';
  const notifications = await notificationRepository.list({
    audiences: isVolunteerView ? ['volunteer'] : audiences,
    status,
  });
  if (isVolunteerView) return volunteerTasks(notifications);
  return notifications.map(publicNotification);
}

export function notifyDonation(donation, { session } = {}) {
  return create(
    { ...donationNotification, referenceId: donation.id, book: { title: donation.title } },
    { session },
  );
}

export async function closeDonationNotification(donationId, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(donationId)) throw new ValidationError('Invalid donation id');
  await notificationRepository.markHandledByReference(
    { ...donationNotification, referenceId: donationId },
    { session },
  );
}

export async function closeReportNotification(reportId, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(reportId)) throw new ValidationError('Invalid report id');
  await notificationRepository.markHandledByReference(
    { audience: 'volunteer', type: 'not_on_shelf', referenceType: 'report', referenceId: reportId },
    { session },
  );
}

export async function closeReshelvingNotification(bookId, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(bookId)) throw new ValidationError('Invalid book id');
  await notificationRepository.markHandledByReference(
    { audience: 'volunteer', type: 'needs_reshelving', referenceType: 'book', referenceId: bookId },
    { session },
  );
}

export async function markHandled({ role, id }, { session } = {}) {
  const audiences = allowedAudiences(role);
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid notification id');

  const filter = { id, audiences };
  const updated = await notificationRepository.markHandled(filter, { session });
  if (updated) return publicNotification(updated);

  const existing = await notificationRepository.findById(filter, { session });
  if (existing) throw new ConflictError('Notification already handled');
  throw new NotFoundError('Notification not found');
}
