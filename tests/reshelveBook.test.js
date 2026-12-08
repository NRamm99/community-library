import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import * as books from '../src/repositories/bookRepository.js';
import { reshelveBook } from '../src/services/reshelveService.js';
import * as notifications from '../src/services/notificationService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  markReshelved: vi.fn(),
  withBookTransaction: vi.fn(),
}));
vi.mock('../src/services/notificationService.js', () => ({ closeReshelvingNotification: vi.fn() }));

const bookId = new Types.ObjectId().toHexString();
const session = {};

beforeEach(() => {
  vi.resetAllMocks();
  books.withBookTransaction.mockImplementation((work) => work(session));
  books.markReshelved.mockResolvedValue(true);
});

describe('reshelveBook', () => {
  it('makes the book available and closes its reshelving task in one transaction', async () => {
    const result = await reshelveBook({ bookId });

    expect(result).toEqual({ id: bookId, status: 'available' });
    expect(books.markReshelved).toHaveBeenCalledWith(bookId, { session });
    expect(notifications.closeReshelvingNotification).toHaveBeenCalledWith(bookId, { session });
  });

  it('throws NotFoundError for an unknown book and closes no task', async () => {
    books.markReshelved.mockResolvedValue(false);
    books.findById.mockResolvedValue(null);

    await expect(reshelveBook({ bookId })).rejects.toBeInstanceOf(NotFoundError);
    expect(notifications.closeReshelvingNotification).not.toHaveBeenCalled();
  });

  it.each(['available', 'on_loan', 'reported_missing', 'lost'])(
    'throws ConflictError for a book that is %s and closes no task',
    async (status) => {
      books.markReshelved.mockResolvedValue(false);
      books.findById.mockResolvedValue({ _id: bookId, status });

      await expect(reshelveBook({ bookId })).rejects.toBeInstanceOf(ConflictError);
      expect(notifications.closeReshelvingNotification).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, 'not-an-id', '123', { $ne: null }])(
    'rejects the book id %o before opening a transaction',
    async (badId) => {
      await expect(reshelveBook({ bookId: badId })).rejects.toBeInstanceOf(ValidationError);
      expect(books.withBookTransaction).not.toHaveBeenCalled();
    },
  );
});
