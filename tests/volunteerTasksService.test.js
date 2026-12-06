import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError, ValidationError } from '../src/errors/index.js';
import { findTaskDetailsByIds } from '../src/repositories/bookRepository.js';
import * as notificationRepository from '../src/repositories/notificationRepository.js';
import { findBookLinksByIds } from '../src/repositories/reportRepository.js';
import { list } from '../src/services/notificationService.js';

vi.mock('../src/repositories/notificationRepository.js', () => ({ list: vi.fn() }));
vi.mock('../src/repositories/reportRepository.js', () => ({ findBookLinksByIds: vi.fn() }));
vi.mock('../src/repositories/bookRepository.js', () => ({ findTaskDetailsByIds: vi.fn() }));

const id = (suffix) => new Types.ObjectId(`65f0c0ffee0000000000${suffix}`);
const bookId = id('a001');
const otherBookId = id('a002');
const reportId = id('b001');
const otherReportId = id('b002');
const donationId = id('c001');
const privateUserId = id('d001');
const createdAt = new Date('2026-12-06T10:00:00Z');
const handledAt = new Date('2026-12-06T11:00:00Z');
const shelf = { code: 'A02', genre: 'Romaner' };
let notifications;
let reports;
let books;

function notification(overrides = {}) {
  return {
    _id: id('e001'),
    audience: 'volunteer',
    type: 'not_on_shelf',
    referenceType: 'report',
    referenceId: reportId,
    book: { title: 'The original title', shelf },
    createdAt,
    handledAt: null,
    ...overrides,
  };
}

function task(overrides = {}) {
  return {
    id: id('e001').toString(),
    audience: 'volunteer',
    type: 'not_on_shelf',
    referenceType: 'report',
    referenceId: reportId.toString(),
    book: {
      title: 'The original title',
      author: 'Alma Beck',
      coverUrl: 'https://example.test/cover.jpg',
      shelf,
    },
    createdAt,
    handledAt: null,
    ...overrides,
  };
}

function includesId(ids, value) {
  return ids.some((entry) => entry.toString() === value.toString());
}

beforeEach(() => {
  vi.resetAllMocks();
  notifications = [notification()];
  reports = [{ _id: reportId, bookId, userId: privateUserId }];
  books = [
    {
      _id: bookId,
      title: 'The current title',
      author: 'Alma Beck',
      coverUrl: 'https://example.test/cover.jpg',
      shelf: { code: 'Z99', genre: 'Current shelf' },
    },
  ];
  notificationRepository.list.mockImplementation(async ({ audiences, status }) =>
    notifications.filter(
      (entry) =>
        audiences.includes(entry.audience) && (status === 'handled') === Boolean(entry.handledAt),
    ),
  );
  findBookLinksByIds.mockImplementation(async (ids) =>
    reports.filter((report) => includesId(ids, report._id)),
  );
  findTaskDetailsByIds.mockImplementation(async (ids) => {
    if (includesId(ids, donationId)) throw new Error('Donation references are not book references');
    return books.filter((book) => includesId(ids, book._id));
  });
});

describe('notificationService volunteer task view', () => {
  it.each(['volunteer', 'admin'])(
    'lists only open volunteer tasks for a %s and enriches the report-linked book',
    async (role) => {
      notifications.push(
        notification({ _id: id('e002'), handledAt }),
        notification({
          _id: id('e003'),
          audience: 'admin',
          type: 'new_donation',
          referenceType: 'donation',
          referenceId: donationId,
        }),
      );
      const before = JSON.stringify(notifications);

      expect(await list({ role, view: 'volunteer-tasks' })).toEqual([task()]);

      expect(JSON.stringify(notifications)).toBe(before);
    },
  );

  it('associates several report and book references by id while preserving list order', async () => {
    const secondBook = {
      _id: otherBookId,
      title: 'A current title',
      author: 'Bo Holm',
      coverUrl: 'https://example.test/other.jpg',
    };
    books = [secondBook, ...books];
    reports = [{ _id: otherReportId, bookId: otherBookId }, ...reports];
    notifications = [
      notification({
        _id: id('e002'),
        referenceId: otherReportId,
        book: { title: 'Other snapshot', shelf: null },
      }),
      notification({
        _id: id('e003'),
        type: 'needs_reshelving',
        referenceType: 'book',
        referenceId: bookId,
        book: { title: 'Returned book snapshot', shelf },
      }),
      notification(),
    ];

    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([
      task({
        id: id('e002').toString(),
        referenceId: otherReportId.toString(),
        book: {
          title: 'Other snapshot',
          author: secondBook.author,
          coverUrl: secondBook.coverUrl,
          shelf: null,
        },
      }),
      task({
        id: id('e003').toString(),
        type: 'needs_reshelving',
        referenceType: 'book',
        referenceId: bookId.toString(),
        book: { ...task().book, title: 'Returned book snapshot' },
      }),
      task(),
    ]);
  });

  it('keeps the original snapshot title and shelf when current book details have changed', async () => {
    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([task()]);
    expect(notifications[0].book).toEqual({ title: 'The original title', shelf });
    expect(books[0].title).toBe('The current title');
  });

  it.each(['volunteer', 'admin'])(
    'lists handled volunteer tasks separately for a %s',
    async (role) => {
      notifications.push(
        notification({ _id: id('e002'), handledAt }),
        notification({ _id: id('e003'), audience: 'admin', handledAt }),
      );

      expect(await list({ role, status: 'handled', view: 'volunteer-tasks' })).toEqual([
        task({ id: id('e002').toString(), handledAt }),
      ]);
      expect(notifications[0].handledAt).toBeNull();
    },
  );

  it('returns an empty list when no tasks match the requested status', async () => {
    expect(await list({ role: 'volunteer', status: 'handled', view: 'volunteer-tasks' })).toEqual(
      [],
    );
  });

  it('returns null author and cover when the report reference cannot be resolved', async () => {
    reports = [];

    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([
      task({ book: { title: 'The original title', author: null, coverUrl: null, shelf } }),
    ]);
  });

  it('returns null author and cover when a linked book no longer exists', async () => {
    books = [];

    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([
      task({ book: { title: 'The original title', author: null, coverUrl: null, shelf } }),
    ]);
  });

  it('returns null author and cover for a direct book reference that no longer exists', async () => {
    notifications[0].referenceType = 'book';
    notifications[0].referenceId = otherBookId;

    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([
      task({
        referenceType: 'book',
        referenceId: otherBookId.toString(),
        book: { title: 'The original title', author: null, coverUrl: null, shelf },
      }),
    ]);
  });

  it('returns null for a cover that has not been registered', async () => {
    delete books[0].coverUrl;

    expect(await list({ role: 'volunteer', view: 'volunteer-tasks' })).toEqual([
      task({ book: { ...task().book, coverUrl: null } }),
    ]);
  });

  it('discards identity and internal fields from notification snapshots and linked records', async () => {
    notifications[0].reporterId = privateUserId;
    notifications[0].reporterName = 'Private Member';
    notifications[0].book.borrower = { id: privateUserId, email: 'private@example.test' };
    notifications[0].book.shelf = { ...shelf, returnerId: privateUserId };
    books[0].borrowerId = privateUserId;
    books[0].borrowerEmail = 'private@example.test';

    const result = await list({ role: 'volunteer', view: 'volunteer-tasks' });

    expect(result).toEqual([task()]);
    for (const secret of [privateUserId.toString(), 'Private Member', 'private@example.test']) {
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  it('keeps the existing default notification shape for admins and does not resolve donation data', async () => {
    const donation = notification({
      _id: id('e002'),
      audience: 'admin',
      type: 'new_donation',
      referenceType: 'donation',
      referenceId: donationId,
      book: { title: 'Donation snapshot', shelf: null },
    });
    notifications.push(donation);
    findBookLinksByIds.mockImplementation(() => {
      throw new Error('Default notifications must not resolve report data');
    });
    findTaskDetailsByIds.mockImplementation(() => {
      throw new Error('Default notifications must not resolve book or donation data');
    });

    expect(await list({ role: 'admin' })).toEqual([
      {
        id: id('e001').toString(),
        audience: 'volunteer',
        type: 'not_on_shelf',
        referenceType: 'report',
        referenceId: reportId.toString(),
        book: { title: 'The original title', shelf },
        createdAt,
        handledAt: null,
      },
      {
        id: id('e002').toString(),
        audience: 'admin',
        type: 'new_donation',
        referenceType: 'donation',
        referenceId: donationId.toString(),
        book: { title: 'Donation snapshot', shelf: null },
        createdAt,
        handledAt: null,
      },
    ]);
  });

  it.each(['unknown', '', null, {}, ['volunteer-tasks']].map((view) => [view]))(
    'rejects invalid view %j',
    async (view) => {
      await expect(list({ role: 'volunteer', view })).rejects.toBeInstanceOf(ValidationError);
    },
  );

  it.each(['unknown', '', null, {}, ['open', 'handled']].map((status) => [status]))(
    'rejects invalid task status %j',
    async (status) => {
      await expect(
        list({ role: 'volunteer', status, view: 'volunteer-tasks' }),
      ).rejects.toBeInstanceOf(ValidationError);
    },
  );

  it('rejects a regular member without returning volunteer tasks', async () => {
    await expect(list({ role: 'user', view: 'volunteer-tasks' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
