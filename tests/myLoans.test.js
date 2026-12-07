import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findActiveByBorrower } from '../src/repositories/loanRepository.js';
import { countByLoan } from '../src/repositories/pingRepository.js';
import { listMyLoans } from '../src/services/loanService.js';

vi.mock('../src/repositories/loanRepository.js', () => ({ findActiveByBorrower: vi.fn() }));
vi.mock('../src/repositories/pingRepository.js', () => ({ countByLoan: vi.fn() }));
vi.mock('../src/repositories/bookRepository.js', () => ({}));

const id = (value) => ({ toString: () => value });

function storedLoan(loanId, title, loanedAt, book = {}) {
  return {
    _id: id(loanId),
    book: { _id: id(`${loanId}-book`), title, author: 'Sofie Holm', ...book },
    borrower: id('member-1'),
    loanedAt: new Date(loanedAt),
    returnedAt: null,
    active: true,
  };
}

beforeEach(() => vi.resetAllMocks());
// BRU-13: these loans have no pings. Set after the reset, so it does not depend on Vitest's reset rules.
beforeEach(() => countByLoan.mockResolvedValue(new Map()));

describe('listMyLoans', () => {
  it('returns the book, loan date and shelf of every loan without the borrower', async () => {
    findActiveByBorrower.mockResolvedValue([
      storedLoan('loan-1', 'Månen over Møllegade', '2026-11-04T10:00:00Z', {
        coverUrl: 'https://covers.example.test/maanen.jpg',
        shelf: { _id: id('shelf-1'), code: 'A03', genre: 'Romaner' },
      }),
    ]);

    expect(await listMyLoans('member-1')).toEqual([
      {
        id: 'loan-1',
        bookId: 'loan-1-book',
        title: 'Månen over Møllegade',
        author: 'Sofie Holm',
        coverUrl: 'https://covers.example.test/maanen.jpg',
        loanedAt: new Date('2026-11-04T10:00:00Z'),
        shelf: { code: 'A03', genre: 'Romaner' },
        pingCount: 0,
      },
    ]);
  });

  it('returns null for a missing cover and shelf', async () => {
    findActiveByBorrower.mockResolvedValue([
      storedLoan('loan-1', 'Natten har øjne', '2026-10-29T10:00:00Z'),
    ]);

    expect(await listMyLoans('member-1')).toEqual([
      expect.objectContaining({ coverUrl: null, shelf: null }),
    ]);
  });

  it('lists the newest loan first', async () => {
    findActiveByBorrower.mockResolvedValue([
      storedLoan('older', 'Natten har øjne', '2026-10-29T10:00:00Z'),
      storedLoan('newer', 'Månen over Møllegade', '2026-11-04T10:00:00Z'),
    ]);

    const loans = await listMyLoans('member-1');

    expect(loans.map(({ id: loanId }) => loanId)).toEqual(['newer', 'older']);
  });
});
