import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../src/errors/index.js';
import * as notificationRepository from '../src/repositories/notificationRepository.js';
import * as notificationService from '../src/services/notificationService.js';

vi.mock('../src/repositories/notificationRepository.js', () => ({
  create: vi.fn(),
  list: vi.fn(),
  markHandled: vi.fn(),
  findById: vi.fn(),
}));

const id = new Types.ObjectId();
const referenceId = new Types.ObjectId();
const createdAt = new Date('2026-01-01T10:00:00Z');
const handledAt = new Date('2026-01-01T11:00:00Z');
const book = { title: 'The Book', shelf: { code: 'A02', genre: 'Romaner' } };
const notification = {
  audience: 'volunteer',
  type: 'not_on_shelf',
  referenceType: 'report',
  referenceId,
  book,
};

function record(fields = {}) {
  return { ...notification, _id: id, createdAt, handledAt: null, ...fields };
}

function publicRecord(fields = {}) {
  return {
    ...notification,
    id: id.toString(),
    referenceId: referenceId.toString(),
    createdAt,
    handledAt: null,
    ...fields,
  };
}

function mockList(records) {
  notificationRepository.list.mockImplementationOnce(async ({ audiences, status }) =>
    records.filter(
      (entry) =>
        audiences.includes(entry.audience) && (status === 'handled') === Boolean(entry.handledAt),
    ),
  );
}

describe('notificationService', () => {
  beforeEach(() => vi.resetAllMocks());

  it('stores the trimmed notification snapshot without identities and returns its public fields', async () => {
    let persisted;
    notificationRepository.create.mockImplementationOnce(async (fields) => {
      persisted = fields;
      return record(fields);
    });

    const result = await notificationService.create({
      ...notification,
      type: '  not_on_shelf  ',
      reporterId: id,
      book: {
        title: '  The Book  ',
        borrower: { id },
        shelf: { code: ' A02 ', genre: ' Romaner ', returner: { id } },
      },
    });

    expect(persisted).toEqual(notification);
    expect(result).toEqual(publicRecord());
  });

  it('creates a donation notification without a shelf inside the supplied transaction', async () => {
    const session = {};
    notificationRepository.create.mockImplementationOnce(async (fields, options) => {
      expect(options.session).toBe(session);
      return record(fields);
    });
    const donation = {
      ...notification,
      audience: 'admin',
      type: 'new_donation',
      referenceType: 'donation',
      book: { title: book.title },
    };

    await expect(notificationService.create(donation, { session })).resolves.toEqual(
      publicRecord({
        ...donation,
        referenceId: referenceId.toString(),
        book: { title: book.title, shelf: null },
      }),
    );
  });

  it.each([
    ['unsupported audience', { audience: 'user' }],
    ['blank type', { type: '  ' }],
    ['unsupported reference type', { referenceType: 'user' }],
    ['invalid reference id', { referenceId: {} }],
    ['missing book title', { book: { shelf: book.shelf } }],
    ['invalid shelf details', { book: { ...book, shelf: { code: 'A02' } } }],
  ])('rejects creation with %s', async (_label, fields) => {
    await expect(notificationService.create({ ...notification, ...fields })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('defaults to open notifications for the volunteer audience and hides identity fields', async () => {
    // ASSUMPTION: When the caller omits status, list open notifications.
    const privateRecord = record({
      reporterId: id,
      book: {
        ...book,
        returner: { id },
        shelf: { ...book.shelf, borrowerId: id },
      },
    });
    mockList([privateRecord, record({ audience: 'admin' }), record({ handledAt })]);

    await expect(notificationService.list({ role: 'volunteer' })).resolves.toEqual([
      publicRecord(),
    ]);
  });

  it('lists handled notifications from both audiences for admins', async () => {
    mockList([record({ handledAt }), record({ audience: 'admin', handledAt }), record()]);

    await expect(notificationService.list({ role: 'admin', status: 'handled' })).resolves.toEqual([
      publicRecord({ handledAt }),
      publicRecord({ audience: 'admin', handledAt }),
    ]);
  });

  it.each(['unknown', ['open', 'handled'], null])('rejects invalid status %j', async (status) => {
    await expect(notificationService.list({ role: 'admin', status })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('rejects listing for a user', async () => {
    await expect(notificationService.list({ role: 'user' })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects marking handled for a user', async () => {
    await expect(notificationService.markHandled({ role: 'user', id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('returns the updated public notification from the supplied transaction', async () => {
    const session = {};
    notificationRepository.markHandled.mockImplementationOnce(async ({ audiences }, options) => {
      expect(options.session).toBe(session);
      return audiences.includes('admin') ? record({ audience: 'admin', handledAt }) : null;
    });

    await expect(
      notificationService.markHandled({ role: 'admin', id }, { session }),
    ).resolves.toEqual(publicRecord({ audience: 'admin', handledAt }));
  });

  it('rejects a malformed notification id as a validation error', async () => {
    await expect(
      notificationService.markHandled({ role: 'admin', id: 'invalid' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('does not disclose an admin notification to a volunteer who tries to mark it handled', async () => {
    // ASSUMPTION: Notifications outside the caller's audience use the same error as missing ones.
    notificationRepository.markHandled.mockResolvedValueOnce(null);
    notificationRepository.findById.mockImplementationOnce(async ({ audiences }) =>
      audiences.includes('admin') ? record({ audience: 'admin', handledAt }) : null,
    );

    await expect(notificationService.markHandled({ role: 'volunteer', id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('rejects marking an unknown notification as not found', async () => {
    notificationRepository.markHandled.mockResolvedValueOnce(null);
    notificationRepository.findById.mockResolvedValueOnce(null);

    await expect(notificationService.markHandled({ role: 'admin', id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('rejects marking an already handled notification again as a conflict', async () => {
    const session = {};
    notificationRepository.markHandled.mockResolvedValueOnce(null);
    notificationRepository.findById.mockImplementationOnce(async ({ audiences }, options) => {
      expect(options.session).toBe(session);
      return audiences.includes('volunteer') ? record({ handledAt }) : null;
    });

    await expect(
      notificationService.markHandled({ role: 'volunteer', id }, { session }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
