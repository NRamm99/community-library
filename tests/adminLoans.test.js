import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors/index.js';
import * as loans from '../src/repositories/loanRepository.js';
import { getAdminLoan, listAdminLoans } from '../src/services/adminLoanService.js';

vi.mock('../src/repositories/loanRepository.js', () => ({
  findActiveForAdmin: vi.fn(),
  findByIdForAdmin: vi.fn(),
}));

const loan = {
  _id: new Types.ObjectId(),
  book: null,
  borrower: { _id: new Types.ObjectId(), name: 'Alma Holm', email: 'alma@example.test' },
  loanedAt: new Date('2026-11-17'),
  active: true,
};

beforeEach(() => vi.resetAllMocks());

describe('admin loan service', () => {
  it('includes only the selected book and borrower fields in the list', async () => {
    loans.findActiveForAdmin.mockResolvedValue([loan]);
    await expect(listAdminLoans()).resolves.toEqual([
      {
        id: loan._id.toString(),
        book: null,
        loanedAt: loan.loanedAt,
        borrower: { id: loan.borrower._id.toString(), name: loan.borrower.name },
      },
    ]);
  });

  it('returns the active state and normalizes a missing return date', async () => {
    loans.findByIdForAdmin.mockResolvedValue(loan);
    await expect(getAdminLoan(loan._id.toString())).resolves.toMatchObject({
      active: true,
      returnedAt: null,
    });
  });

  it('rejects invalid and unknown loan ids', async () => {
    loans.findByIdForAdmin.mockResolvedValue(null);
    await expect(getAdminLoan('invalid')).rejects.toBeInstanceOf(ValidationError);
    await expect(getAdminLoan(loan._id.toString())).rejects.toBeInstanceOf(NotFoundError);
  });
});
