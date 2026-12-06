import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as books from '../src/repositories/bookRepository.js';
import * as donations from '../src/repositories/donationRepository.js';
import * as shelves from '../src/repositories/shelfRepository.js';
import { approveDonation } from '../src/services/donationService.js';
import { closeDonationNotification } from '../src/services/notificationService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({ create: vi.fn() }));
vi.mock('../src/repositories/donationRepository.js', () => ({
  withDonationTransaction: vi.fn(),
  markApproved: vi.fn(),
  existsById: vi.fn(),
}));
vi.mock('../src/repositories/shelfRepository.js', () => ({ findById: vi.fn() }));
vi.mock('../src/services/notificationService.js', () => ({ closeDonationNotification: vi.fn() }));

const donationId = new Types.ObjectId().toString();
const shelfId = new Types.ObjectId();
const bookId = new Types.ObjectId();
const session = {};
const bookDetails = {
  title: 'Brev til en ø',
  author: 'Iben Vang',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
  description: 'En brevroman.',
  coverUrl: null,
};

const approve = (input = { shelfId: shelfId.toString() }) => approveDonation({ donationId, input });

beforeEach(() => {
  vi.resetAllMocks();
  donations.withDonationTransaction.mockImplementation((work) => work(session));
  shelves.findById.mockResolvedValue({ _id: shelfId, code: 'A02', genre: 'Roman' });
  donations.markApproved.mockResolvedValue({
    ...bookDetails,
    _id: new Types.ObjectId(donationId),
    publicationYear: null,
    donor: new Types.ObjectId(),
    status: 'approved',
  });
  books.create.mockResolvedValue({ _id: bookId });
});

describe('approveDonation', () => {
  it('creates an available book from the donation and closes the notification in the same transaction', async () => {
    await expect(approve()).resolves.toEqual({
      id: donationId,
      status: 'approved',
      bookId: bookId.toString(),
    });

    expect(shelves.findById).toHaveBeenCalledWith(shelfId.toString(), { session });
    expect(donations.markApproved).toHaveBeenCalledWith(donationId, { session });
    expect(books.create).toHaveBeenCalledWith(
      { ...bookDetails, shelfId, status: 'available' },
      { session },
    );
    expect(closeDonationNotification).toHaveBeenCalledWith(donationId, { session });
  });

  it('rejects a filter object as a shelf id before accessing the database', async () => {
    await expect(approve({ shelfId: { $ne: null } })).rejects.toMatchObject({ status: 400 });
    expect(donations.withDonationTransaction).not.toHaveBeenCalled();
  });

  it('does not update the donation or create a book when the shelf does not exist', async () => {
    shelves.findById.mockResolvedValue(null);
    await expect(approve()).rejects.toMatchObject({ status: 400 });
    expect(donations.markApproved).not.toHaveBeenCalled();
    expect(books.create).not.toHaveBeenCalled();
  });

  it.each([
    [true, 409],
    [false, 404],
  ])(
    'reports an unchanged donation (exists: %s) as %i and creates no book',
    async (exists, status) => {
      donations.markApproved.mockResolvedValue(null);
      donations.existsById.mockResolvedValue(exists);
      await expect(approve()).rejects.toMatchObject({ status });
      expect(books.create).not.toHaveBeenCalled();
    },
  );
});
