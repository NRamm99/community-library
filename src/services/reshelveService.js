import mongoose from 'mongoose';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { findById, markReshelved, withBookTransaction } from '../repositories/bookRepository.js';
import { closeReshelvingNotification } from './notificationService.js';

// FRI-05: a volunteer has put a returned book back on its shelf. The status and the task change together.
export async function reshelveBook({ bookId }) {
  if (!mongoose.isObjectIdOrHexString(bookId)) throw new ValidationError('Invalid book id');

  return withBookTransaction(async (session) => {
    const options = { session };
    if (!(await markReshelved(bookId, options))) {
      if (await findById(bookId, options)) throw new ConflictError('Book does not need reshelving');
      throw new NotFoundError('Book not found');
    }
    await closeReshelvingNotification(bookId, options);
    return { id: bookId.toString(), status: 'available' };
  });
}
