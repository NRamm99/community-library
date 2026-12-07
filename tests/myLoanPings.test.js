import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findActiveByBorrower } from '../src/repositories/loanRepository.js';
import { countByLoan } from '../src/repositories/pingRepository.js';
import { listMyLoans } from '../src/services/loanService.js';

vi.mock('../src/repositories/loanRepository.js', () => ({ findActiveByBorrower: vi.fn() }));
vi.mock('../src/repositories/pingRepository.js', () => ({ countByLoan: vi.fn() }));
vi.mock('../src/repositories/bookRepository.js', () => ({}));

const id = (value) => ({ toString: () => value });

function storedLoan(loanId) {
  return {
    _id: id(loanId),
    book: { _id: id(`${loanId}-book`), title: 'Natten har øjne', author: 'Lea Nørgaard' },
    loanedAt: new Date('2026-10-29T10:00:00Z'),
  };
}

beforeEach(() => vi.resetAllMocks());

describe('listMyLoans ping count', () => {
  it('adds the number of pings to each loan and uses 0 for a loan without pings', async () => {
    findActiveByBorrower.mockResolvedValue([storedLoan('pinged'), storedLoan('quiet')]);
    countByLoan.mockResolvedValue(new Map([['pinged', 2]]));

    const loans = await listMyLoans('member-1');

    expect(loans.map(({ id: loanId, pingCount }) => [loanId, pingCount])).toEqual([
      ['pinged', 2],
      ['quiet', 0],
    ]);
  });
});
