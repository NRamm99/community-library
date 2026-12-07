import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '../src/errors/index.js';
import { findActiveByBorrower } from '../src/repositories/loanRepository.js';
import { findById } from '../src/repositories/userRepository.js';
import { getMemberDetails } from '../src/services/memberService.js';

vi.mock('../src/repositories/userRepository.js', () => ({ findById: vi.fn() }));
vi.mock('../src/repositories/loanRepository.js', () => ({ findActiveByBorrower: vi.fn() }));

const id = (value) => ({ toString: () => value });

beforeEach(() => vi.resetAllMocks());

describe('getMemberDetails', () => {
  it('returns only the contact details, role and active loans of the member', async () => {
    findById.mockResolvedValue({
      _id: id('member-1'),
      name: 'Maja Lund',
      email: 'maja@example.test',
      role: 'user',
      isGlobalAdmin: false,
      passwordHash: 'secret-hash',
    });
    findActiveByBorrower.mockResolvedValue([
      {
        _id: id('loan-1'),
        book: { _id: id('book-1'), title: 'Stille vand', author: 'Bo Holm' },
        borrower: id('member-1'),
        loanedAt: new Date('2026-08-01T10:00:00Z'),
        returnedAt: null,
        active: true,
      },
    ]);

    expect(await getMemberDetails('member-1')).toEqual({
      id: 'member-1',
      name: 'Maja Lund',
      email: 'maja@example.test',
      role: 'user',
      isGlobalAdmin: false,
      activeLoans: [
        {
          id: 'loan-1',
          bookId: 'book-1',
          title: 'Stille vand',
          author: 'Bo Holm',
          loanedAt: new Date('2026-08-01T10:00:00Z'),
        },
      ],
    });
  });

  it('throws NotFoundError when the member does not exist', async () => {
    findById.mockResolvedValue(null);

    await expect(getMemberDetails('missing')).rejects.toBeInstanceOf(NotFoundError);
  });
});
