import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import { findById } from '../src/repositories/bookRepository.js';
import { findActiveLoanForPing } from '../src/repositories/loanRepository.js';
import { savePing } from '../src/repositories/pingRepository.js';
import { sendPing } from '../src/services/pingService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ findById: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({ findActiveLoanForPing: vi.fn() }));
vi.mock('../src/repositories/pingRepository.js', () => ({ savePing: vi.fn() }));

const bookId = new Types.ObjectId('65f0c0ffee0000000000abcd');
const loanId = new Types.ObjectId('65f0c0ffee0000000000abce');
const userId = '65f0c0ffee0000000000abcf';
const borrowerId = new Types.ObjectId('65f0c0ffee0000000000abd0');
const pingId = new Types.ObjectId('65f0c0ffee0000000000abd1');
const now = new Date('2026-12-05T12:00:00Z');
const millisecondsPerDay = 24 * 60 * 60 * 1000;
const createdAt = new Date('2026-12-05T12:00:00Z');
let book;
let loan;
let pings;

function activeLoan(overrides = {}) {
  return {
    _id: loanId,
    borrower: borrowerId,
    loanedAt: new Date(now.getTime() - 31 * millisecondsPerDay),
    // Private information must never be copied into a ping response or error.
    borrowerName: 'Private Borrower',
    borrowerEmail: 'private-borrower@example.test',
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  book = { _id: bookId, status: 'on_loan' };
  loan = activeLoan();
  pings = [];

  findById.mockImplementation(async (id) =>
    id?.toString().toLowerCase() === bookId.toString() ? book : null,
  );
  findActiveLoanForPing.mockImplementation(async (id) =>
    id?.toString().toLowerCase() === bookId.toString() ? loan : null,
  );
  savePing.mockImplementation(async (fields) => {
    const saved = pings.find(
      (ping) =>
        ping.loan.toString() === fields.loan.toString() &&
        ping.sender.toString().toLowerCase() === fields.sender.toString().toLowerCase(),
    );
    if (saved) return { created: false, ping: saved };
    const ping = { _id: pingId, ...fields, createdAt };
    pings.push(ping);
    return { created: true, ping };
  });
});

afterEach(() => vi.useRealTimers());

describe('sendPing', () => {
  it('saves a ping on the active loan after 30 days and returns only its id and timestamp', async () => {
    const result = await sendPing({ bookId: bookId.toString(), userId, role: 'user' });

    expect(result).toEqual({ created: true, ping: { id: pingId.toString(), createdAt } });
    expect(pings).toEqual([{ _id: pingId, loan: loanId, sender: userId, createdAt }]);
    const responseText = JSON.stringify(result);
    for (const secret of [
      borrowerId.toString(),
      loanId.toString(),
      userId,
      loan.borrowerName,
      loan.borrowerEmail,
    ]) {
      expect(responseText).not.toContain(secret);
    }
    expect(Object.keys(result.ping).sort()).toEqual(['createdAt', 'id']);
  });

  it('allows a ping at the exact 30-day boundary', async () => {
    loan.loanedAt = new Date(now.getTime() - 30 * millisecondsPerDay);

    expect(await sendPing({ bookId: bookId.toString(), userId, role: 'user' })).toEqual({
      created: true,
      ping: { id: pingId.toString(), createdAt },
    });
    expect(pings).toHaveLength(1);
  });

  it('rejects a loan that is one millisecond short of 30 days', async () => {
    loan.loanedAt = new Date(now.getTime() - 30 * millisecondsPerDay + 1);

    await expect(
      sendPing({ bookId: bookId.toString(), userId, role: 'user' }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(pings).toEqual([]);
  });

  it.each(['user', 'volunteer', 'admin'])(
    'allows another borrower to be pinged by a %s',
    async (role) => {
      expect(await sendPing({ bookId: bookId.toString(), userId, role })).toEqual({
        created: true,
        ping: { id: pingId.toString(), createdAt },
      });
      expect(pings).toHaveLength(1);
    },
  );

  it.each([borrowerId.toString(), borrowerId.toString().toUpperCase(), borrowerId])(
    "rejects a ping on the requester's own loan for id %s",
    async (ownUserId) => {
      await expect(
        sendPing({ bookId: bookId.toString(), userId: ownUserId, role: 'user' }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(pings).toEqual([]);
    },
  );

  it('rejects a book without an active loan and leaves storage unchanged', async () => {
    loan = null;

    await expect(
      sendPing({ bookId: bookId.toString(), userId, role: 'user' }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(pings).toEqual([]);
  });

  it('uses the same anonymous conflict message for recent, own and missing active loans', async () => {
    const errors = [];
    const cases = [
      activeLoan({ loanedAt: new Date(now.getTime() - 29 * millisecondsPerDay) }),
      activeLoan({ borrower: new Types.ObjectId(userId) }),
      null,
    ];
    for (const currentLoan of cases) {
      loan = currentLoan;
      errors.push(
        await sendPing({ bookId: bookId.toString(), userId, role: 'user' }).catch((error) => error),
      );
    }

    for (const error of errors) {
      expect(error).toBeInstanceOf(ConflictError);
      expect(error.message).toBe(errors[0].message);
      for (const secret of [
        borrowerId.toString(),
        userId,
        loanId.toString(),
        'Private Borrower',
        'private-borrower@example.test',
      ]) {
        expect(error.message).not.toContain(secret);
      }
    }
    expect(pings).toEqual([]);
  });

  // ASSUMPTION: a new ping means HTTP 201; a repeated ping returns the existing ping with HTTP 200.
  it('returns the original ping on a repeated request without creating a second record', async () => {
    const first = await sendPing({ bookId: bookId.toString(), userId, role: 'user' });
    vi.setSystemTime(new Date(now.getTime() + millisecondsPerDay));

    const repeat = await sendPing({ bookId: bookId.toString(), userId, role: 'user' });

    expect(first).toEqual({ created: true, ping: { id: pingId.toString(), createdAt } });
    expect(repeat).toEqual({ created: false, ping: first.ping });
    expect(pings).toEqual([{ _id: pingId, loan: loanId, sender: userId, createdAt }]);
  });

  it('returns not found for an unknown book without saving a ping', async () => {
    book = null;

    await expect(
      sendPing({ bookId: bookId.toString(), userId, role: 'user' }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(pings).toEqual([]);
  });

  it.each(['user', 'volunteer'])(
    'hides a lost book from a %s without saving a ping',
    async (role) => {
      book.status = 'lost';

      await expect(sendPing({ bookId: bookId.toString(), userId, role })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect(pings).toEqual([]);
    },
  );

  it.each([undefined, null, 'invalid-id', '123', { $ne: null }, [bookId.toString()]])(
    'rejects the malformed book id %s without saving a ping',
    async (invalidBookId) => {
      await expect(
        sendPing({ bookId: invalidBookId, userId, role: 'user' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(pings).toEqual([]);
    },
  );

  it.each([undefined, null, 'invalid-id', '123', { $ne: null }, [userId]])(
    'rejects the malformed sender id %s without saving a ping',
    async (invalidUserId) => {
      await expect(
        sendPing({ bookId: bookId.toString(), userId: invalidUserId, role: 'user' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(pings).toEqual([]);
    },
  );

  it('propagates a repository failure without returning a successful confirmation', async () => {
    const failure = new Error('Database unavailable');
    savePing.mockRejectedValue(failure);

    await expect(sendPing({ bookId: bookId.toString(), userId, role: 'user' })).rejects.toBe(
      failure,
    );
    expect(pings).toEqual([]);
  });
});
