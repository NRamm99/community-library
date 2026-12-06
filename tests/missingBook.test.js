import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as reports from '../src/repositories/reportRepository.js';
import { reportMissingBook } from '../src/services/reportService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  markMissing: vi.fn(),
}));
vi.mock('../src/repositories/reportRepository.js', () => ({
  create: vi.fn(),
  hasOpenBookReport: vi.fn(),
  withReportTransaction: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ create: vi.fn() }));

const bookId = new Types.ObjectId();
const input = { bookId, userId: new Types.ObjectId(), role: 'user', type: 'not_on_shelf' };

beforeEach(() => {
  vi.resetAllMocks();
  reports.withReportTransaction.mockImplementation((work) => work({}));
  books.findById.mockResolvedValue({ _id: bookId, title: 'Havet imellem os', status: 'available' });
  books.markMissing.mockResolvedValue(true);
});

describe('reportMissingBook', () => {
  it('rejects a loan report type', async () => {
    await expect(reportMissingBook({ ...input, type: 'worn_out' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('hides a lost book from a member', async () => {
    books.findById.mockResolvedValue({ status: 'lost' });
    await expect(reportMissingBook(input)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns a conflict if the available status cannot be claimed', async () => {
    books.markMissing.mockResolvedValue(false);
    await expect(reportMissingBook(input)).rejects.toBeInstanceOf(ConflictError);
  });

  it('returns a public summary of the saved report', async () => {
    const reportId = new Types.ObjectId();
    const createdAt = new Date();
    reports.create.mockResolvedValue({ _id: reportId, ...input, createdAt });
    await expect(reportMissingBook(input)).resolves.toEqual({
      id: reportId.toString(),
      bookId: bookId.toString(),
      type: 'not_on_shelf',
      createdAt,
    });
  });
});
