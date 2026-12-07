import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import * as donations from '../src/repositories/donationRepository.js';
import { rejectDonation } from '../src/services/donationService.js';
import { closeDonationNotification } from '../src/services/notificationService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ create: vi.fn() }));
vi.mock('../src/repositories/donationRepository.js', () => ({
  withDonationTransaction: vi.fn(),
  markRejected: vi.fn(),
  existsById: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ closeDonationNotification: vi.fn() }));

const donationId = new Types.ObjectId().toString();
const session = {};

beforeEach(() => {
  vi.resetAllMocks();
  donations.withDonationTransaction.mockImplementation((work) => work(session));
  donations.markRejected.mockResolvedValue({
    _id: new Types.ObjectId(donationId),
    status: 'rejected',
  });
});

describe('rejectDonation', () => {
  it('rejects the donation and closes its notification in the same transaction', async () => {
    await expect(rejectDonation({ donationId })).resolves.toEqual({
      id: donationId,
      status: 'rejected',
    });

    expect(donations.markRejected).toHaveBeenCalledWith(donationId, { session });
    expect(closeDonationNotification).toHaveBeenCalledWith(donationId, { session });
  });

  it('never creates a book', async () => {
    await rejectDonation({ donationId });

    expect(books.create).not.toHaveBeenCalled();
  });

  it('throws ConflictError when the donation was already processed', async () => {
    donations.markRejected.mockResolvedValue(null);
    donations.existsById.mockResolvedValue(true);

    await expect(rejectDonation({ donationId })).rejects.toBeInstanceOf(ConflictError);

    expect(closeDonationNotification).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when the donation does not exist', async () => {
    donations.markRejected.mockResolvedValue(null);
    donations.existsById.mockResolvedValue(false);

    await expect(rejectDonation({ donationId })).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each(['not-an-id', '123', { $ne: null }, undefined])(
    'throws ValidationError for the id %o before touching the database',
    async (badId) => {
      await expect(rejectDonation({ donationId: badId })).rejects.toBeInstanceOf(ValidationError);

      expect(donations.withDonationTransaction).not.toHaveBeenCalled();
    },
  );
});
