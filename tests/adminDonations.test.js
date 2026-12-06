import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors/index.js';
import * as donations from '../src/repositories/donationRepository.js';
import { getDonationDetails, listPendingDonations } from '../src/services/donationService.js';

vi.mock('../src/repositories/donationRepository.js', () => ({
  findPending: vi.fn(),
  findByIdWithDonorName: vi.fn(),
}));

const donation = {
  _id: new Types.ObjectId(),
  title: 'Brev til en ø',
  author: 'Iben Vang',
  status: 'pending',
  createdAt: new Date('2026-11-17'),
  donor: { name: 'Alma Holm' },
};

beforeEach(() => vi.resetAllMocks());

describe('admin donation service', () => {
  it('maps pending donations to list fields', async () => {
    donations.findPending.mockResolvedValue([donation]);
    await expect(listPendingDonations()).resolves.toEqual([
      {
        id: donation._id.toString(),
        title: donation.title,
        author: donation.author,
        status: donation.status,
        createdAt: donation.createdAt,
      },
    ]);
  });

  it('returns donor name and fills missing optional book fields with null', async () => {
    donations.findByIdWithDonorName.mockResolvedValue(donation);
    await expect(getDonationDetails(donation._id.toString())).resolves.toMatchObject({
      donor: { name: 'Alma Holm' },
      publicationYear: null,
      description: null,
      coverUrl: null,
    });
  });

  it('rejects invalid donation ids', async () => {
    await expect(getDonationDetails('invalid')).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects unknown donation ids', async () => {
    donations.findByIdWithDonorName.mockResolvedValue(null);
    await expect(getDonationDetails(donation._id.toString())).rejects.toBeInstanceOf(NotFoundError);
  });
});
