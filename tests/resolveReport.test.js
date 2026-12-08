import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as reports from '../src/repositories/reportRepository.js';
import * as notifications from '../src/services/notificationService.js';
import { resolveReport } from '../src/services/reportService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  markFound: vi.fn(),
  markMissingBookLost: vi.fn(),
}));
vi.mock('../src/repositories/reportRepository.js', () => ({
  closeOpenBookReport: vi.fn(),
  findById: vi.fn(),
  withReportTransaction: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ closeReportNotification: vi.fn() }));

const reportId = new Types.ObjectId().toHexString();
const bookId = new Types.ObjectId();
const closedAt = new Date('2026-12-08T10:00:00Z');
const session = {};

beforeEach(() => {
  vi.resetAllMocks();
  reports.withReportTransaction.mockImplementation((work) => work(session));
  reports.closeOpenBookReport.mockImplementation(async (_id, resolution) => ({
    _id: reportId,
    bookId,
    type: 'not_on_shelf',
    resolution,
    closedAt,
  }));
  books.markFound.mockResolvedValue(true);
  books.markMissingBookLost.mockResolvedValue(true);
});

describe('resolveReport', () => {
  it('makes the book available and closes the report and its task when found', async () => {
    const result = await resolveReport({ reportId, resolution: 'found' });

    expect(result).toEqual({
      id: reportId,
      bookId: bookId.toString(),
      type: 'not_on_shelf',
      resolution: 'found',
      closedAt,
    });
    expect(reports.closeOpenBookReport).toHaveBeenCalledWith(reportId, 'found', { session });
    expect(books.markFound).toHaveBeenCalledWith(bookId, { session });
    expect(books.markMissingBookLost).not.toHaveBeenCalled();
    expect(notifications.closeReportNotification).toHaveBeenCalledWith(reportId, { session });
  });

  it('marks the book lost and closes the report and its task when lost', async () => {
    const result = await resolveReport({ reportId, resolution: 'lost' });

    expect(result.resolution).toBe('lost');
    expect(books.markMissingBookLost).toHaveBeenCalledWith(bookId, { session });
    expect(books.markFound).not.toHaveBeenCalled();
    expect(notifications.closeReportNotification).toHaveBeenCalledWith(reportId, { session });
  });

  it('throws NotFoundError for an unknown report', async () => {
    reports.closeOpenBookReport.mockResolvedValue(null);
    reports.findById.mockResolvedValue(null);

    await expect(resolveReport({ reportId, resolution: 'found' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(books.markFound).not.toHaveBeenCalled();
  });

  it.each([
    ['already closed', { type: 'not_on_shelf', closedAt }],
    ['of another type', { type: 'worn_out', closedAt: null }],
  ])('throws ConflictError for a report that is %s', async (_label, existing) => {
    reports.closeOpenBookReport.mockResolvedValue(null);
    reports.findById.mockResolvedValue({ _id: reportId, ...existing });

    await expect(resolveReport({ reportId, resolution: 'lost' })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(books.markMissingBookLost).not.toHaveBeenCalled();
    expect(notifications.closeReportNotification).not.toHaveBeenCalled();
  });

  it.each([
    ['found', 'markFound'],
    ['lost', 'markMissingBookLost'],
  ])(
    'throws ConflictError and closes no task when the book is not reported missing (%s)',
    async (resolution, update) => {
      books[update].mockResolvedValue(false);

      await expect(resolveReport({ reportId, resolution })).rejects.toBeInstanceOf(ConflictError);
      expect(notifications.closeReportNotification).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, '', 'Found', 'available', 'both', { $ne: null }, ['found'], 1])(
    'rejects the resolution %o before opening a transaction',
    async (resolution) => {
      await expect(resolveReport({ reportId, resolution })).rejects.toBeInstanceOf(ValidationError);
      expect(reports.withReportTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }])(
    'rejects the report id %o before opening a transaction',
    async (badId) => {
      await expect(resolveReport({ reportId: badId, resolution: 'found' })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(reports.withReportTransaction).not.toHaveBeenCalled();
    },
  );
});
