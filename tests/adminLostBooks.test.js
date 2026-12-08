import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as books from '../src/repositories/bookRepository.js';
import * as reports from '../src/repositories/reportRepository.js';
import { listLostBooks } from '../src/services/adminBookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findLost: vi.fn() }));
vi.mock('../src/repositories/reportRepository.js', () => ({ findLossReports: vi.fn() }));

const bookOne = {
  _id: new Types.ObjectId(),
  title: 'Havet imellem os',
  author: 'Alma Beck',
  shelf: { code: 'A02', genre: 'Romaner', _id: new Types.ObjectId() },
  coverUrl: 'https://example.test/cover.jpg',
  status: 'lost',
};
const bookTwo = { ...bookOne, _id: new Types.ObjectId(), title: 'Natten har øjne', shelf: null };

const lostByBorrower = (book, createdAt) => ({
  _id: new Types.ObjectId(),
  bookId: book._id,
  type: 'lost_by_borrower',
  createdAt: new Date(createdAt),
  closedAt: null,
  resolution: null,
  userId: new Types.ObjectId(),
  note: 'Private note',
});
const notFound = (book, createdAt, closedAt) => ({
  _id: new Types.ObjectId(),
  bookId: book._id,
  type: 'not_on_shelf',
  createdAt: new Date(createdAt),
  closedAt: new Date(closedAt),
  resolution: 'lost',
  userId: new Types.ObjectId(),
  note: null,
});

beforeEach(() => vi.resetAllMocks());

describe('listLostBooks', () => {
  it('returns an empty list and does not look for reports when no book is lost', async () => {
    books.findLost.mockResolvedValue([]);

    expect(await listLostBooks()).toEqual([]);
    expect(reports.findLossReports).not.toHaveBeenCalled();
  });

  it('shows a book reported lost by the borrower with the date of the report', async () => {
    books.findLost.mockResolvedValue([bookOne]);
    reports.findLossReports.mockResolvedValue([lostByBorrower(bookOne, '2026-12-01T10:00:00Z')]);

    expect(await listLostBooks()).toEqual([
      {
        id: bookOne._id.toString(),
        title: 'Havet imellem os',
        author: 'Alma Beck',
        shelf: { code: 'A02', genre: 'Romaner' },
        lostAt: new Date('2026-12-01T10:00:00Z'),
        reason: 'lost_by_borrower',
      },
    ]);
  });

  it('shows a book a volunteer could not find with the date it was closed', async () => {
    books.findLost.mockResolvedValue([bookTwo]);
    reports.findLossReports.mockResolvedValue([
      notFound(bookTwo, '2026-11-20T10:00:00Z', '2026-12-03T09:00:00Z'),
    ]);

    expect(await listLostBooks()).toEqual([
      expect.objectContaining({
        shelf: null,
        lostAt: new Date('2026-12-03T09:00:00Z'),
        reason: 'not_found',
      }),
    ]);
  });

  it('uses the newest report when a book has more than one', async () => {
    books.findLost.mockResolvedValue([bookOne]);
    reports.findLossReports.mockResolvedValue([
      lostByBorrower(bookOne, '2026-10-01T10:00:00Z'),
      notFound(bookOne, '2026-11-01T10:00:00Z', '2026-12-05T10:00:00Z'),
    ]);

    expect(await listLostBooks()).toEqual([
      expect.objectContaining({ reason: 'not_found', lostAt: new Date('2026-12-05T10:00:00Z') }),
    ]);
  });

  it('keeps a book without any report, with an unknown reason and date', async () => {
    books.findLost.mockResolvedValue([bookOne]);
    reports.findLossReports.mockResolvedValue([]);

    expect(await listLostBooks()).toEqual([
      expect.objectContaining({ id: bookOne._id.toString(), reason: null, lostAt: null }),
    ]);
  });

  it('lists the newest first and puts books without a date last', async () => {
    books.findLost.mockResolvedValue([bookOne, bookTwo, { ...bookOne, _id: new Types.ObjectId() }]);
    reports.findLossReports.mockResolvedValue([
      lostByBorrower(bookOne, '2026-11-01T10:00:00Z'),
      lostByBorrower(bookTwo, '2026-12-01T10:00:00Z'),
    ]);

    const list = await listLostBooks();

    expect(list.map(({ title, lostAt }) => [title, lostAt?.toISOString() ?? null])).toEqual([
      ['Natten har øjne', '2026-12-01T10:00:00.000Z'],
      ['Havet imellem os', '2026-11-01T10:00:00.000Z'],
      ['Havet imellem os', null],
    ]);
  });

  it('exposes only the listed fields, never the reporter, notes or cover', async () => {
    books.findLost.mockResolvedValue([bookOne]);
    reports.findLossReports.mockResolvedValue([lostByBorrower(bookOne, '2026-12-01T10:00:00Z')]);

    const [entry] = await listLostBooks();

    expect(Object.keys(entry).sort()).toEqual(
      ['author', 'id', 'lostAt', 'reason', 'shelf', 'title'].sort(),
    );
    expect(Object.keys(entry.shelf).sort()).toEqual(['code', 'genre']);
  });

  it('asks for the reports of the lost books only', async () => {
    books.findLost.mockResolvedValue([bookOne, bookTwo]);
    reports.findLossReports.mockResolvedValue([]);

    await listLostBooks();

    expect(reports.findLossReports).toHaveBeenCalledWith([bookOne._id, bookTwo._id]);
  });
});
