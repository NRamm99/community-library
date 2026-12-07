import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import * as loans from '../src/repositories/loanRepository.js';
import * as pings from '../src/repositories/pingRepository.js';
import { listFollowUpLoans } from '../src/services/adminLoanService.js';

vi.mock('../src/repositories/loanRepository.js', () => ({
  findActiveLoanedBeforeForAdmin: vi.fn(),
}));

vi.mock('../src/repositories/pingRepository.js', () => ({
  countByLoan: vi.fn(),
}));

const now = new Date('2026-12-07T12:00:00Z');
const daysAgo = (days) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

function loan({ days, book = null, borrower = null }) {
  return { _id: new Types.ObjectId(), book, borrower, loanedAt: daysAgo(days) };
}

function pingCounts(...entries) {
  return new Map(entries.map(([found, count]) => [found._id.toString(), count]));
}

beforeEach(() => vi.resetAllMocks());

describe('listFollowUpLoans', () => {
  it('returns each pinged loan with its days on loan and ping count', async () => {
    const pinged = loan({ days: 130 });
    const notPinged = loan({ days: 125 });
    loans.findActiveLoanedBeforeForAdmin.mockResolvedValue([pinged, notPinged]);
    pings.countByLoan.mockResolvedValue(pingCounts([pinged, 3]));

    await expect(listFollowUpLoans('120', now)).resolves.toEqual([
      {
        id: pinged._id.toString(),
        book: null,
        borrower: null,
        loanedAt: pinged.loanedAt,
        days: 130,
        pingCount: 3,
      },
    ]);
  });

  it('returns only the book title and author and the borrower name and email', async () => {
    const bookId = new Types.ObjectId();
    const borrowerId = new Types.ObjectId();
    const found = loan({
      days: 200,
      book: { _id: bookId, title: 'Brev til en ø', author: 'Iben Vang', status: 'on_loan' },
      borrower: { _id: borrowerId, name: 'Alma Holm', email: 'alma@example.test', role: 'user' },
    });
    loans.findActiveLoanedBeforeForAdmin.mockResolvedValue([found]);
    pings.countByLoan.mockResolvedValue(pingCounts([found, 1]));

    const [result] = await listFollowUpLoans(undefined, now);
    expect(result.book).toEqual({
      id: bookId.toString(),
      title: 'Brev til en ø',
      author: 'Iben Vang',
    });
    expect(result.borrower).toEqual({
      id: borrowerId.toString(),
      name: 'Alma Holm',
      email: 'alma@example.test',
    });
  });

  it('returns an empty list when no long loans are pinged', async () => {
    loans.findActiveLoanedBeforeForAdmin.mockResolvedValue([loan({ days: 300 })]);
    pings.countByLoan.mockResolvedValue(new Map());

    await expect(listFollowUpLoans('120', now)).resolves.toEqual([]);
  });

  it.each(['abc', '', '0', '-1', '2.5', '3651', ['30', '60'], { $gt: '1' }])(
    'rejects minDays %j with a ValidationError',
    async (minDays) => {
      await expect(listFollowUpLoans(minDays, now)).rejects.toBeInstanceOf(ValidationError);
    },
  );

  it.each(['1', '120', '3650'])('accepts minDays %s', async (minDays) => {
    loans.findActiveLoanedBeforeForAdmin.mockResolvedValue([]);
    pings.countByLoan.mockResolvedValue(new Map());

    await expect(listFollowUpLoans(minDays, now)).resolves.toEqual([]);
  });
});
