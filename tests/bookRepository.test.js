import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import { create, findAll, findById } from '../src/repositories/bookRepository.js';
import { useTestDatabase } from './helpers/testDatabase.js';

function bookFields(overrides = {}) {
  // ASSUMPTION: Book types use English enum values. Age groups are stored as labels.
  return {
    title: 'A Library Book',
    author: 'Alex Example',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    status: 'available',
    ...overrides,
  };
}

describe('bookRepository', () => {
  const getConnection = useTestDatabase();

  async function createShelf() {
    const shelf = { code: 'A02', genre: 'Romaner' };
    const { insertedId } = await getConnection().db.collection('shelves').insertOne(shelf);
    return { _id: insertedId, ...shelf };
  }

  it('retrieves a book with its original shelf id and the shelf code and genre', async () => {
    const shelf = await createShelf();
    const fields = bookFields({
      shelfId: shelf._id,
      publicationYear: 2024,
      description: 'A story about a community library.',
      coverUrl: 'https://example.test/cover.jpg',
    });
    const book = await create(fields);

    expect(await findById(book._id.toString())).toMatchObject({
      ...fields,
      _id: book._id,
      shelf,
    });
  });

  it('persists a book without a shelf and returns null for the missing shelf', async () => {
    const book = await create(bookFields({ status: 'needs_reshelving' }));
    const saved = await getConnection().db.collection('books').findOne({ _id: book._id });

    expect(saved).toMatchObject({ _id: book._id, shelfId: null });
    expect(await findById(book._id)).toMatchObject({ shelfId: null, shelf: null });
  });

  it.each(['available', 'on_loan', 'needs_reshelving', 'reported_missing', 'lost'])(
    'persists the shared book status %s',
    async (status) => {
      const book = await create(bookFields({ status }));
      const saved = await getConnection().db.collection('books').findOne({ _id: book._id });

      expect(saved?.status).toBe(status);
    },
  );

  it('rejects a status outside the shared vocabulary', async () => {
    await expect(create(bookFields({ status: 'unknown' }))).rejects.toBeInstanceOf(ValidationError);
    expect(await getConnection().db.collection('books').countDocuments()).toBe(0);
  });

  it('requires the caller to provide the initial status', async () => {
    // ASSUMPTION: The caller sets the status explicitly when creating a book.
    await expect(create(bookFields({ status: undefined }))).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a book type outside fiction and nonfiction', async () => {
    // ASSUMPTION: Book types use English enum values.
    await expect(create(bookFields({ type: 'unknown' }))).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a fractional publication year', async () => {
    // ASSUMPTION: A supplied publication year is a positive whole year.
    await expect(create(bookFields({ publicationYear: 2024.5 }))).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('returns an empty list when no books exist', async () => {
    expect(await findAll()).toEqual([]);
  });

  it('lists stored books with or without a shelf', async () => {
    const shelf = await createShelf();
    const bookOnShelf = await create(bookFields({ shelfId: shelf._id }));
    const bookWithoutShelf = await create(bookFields({ status: 'lost' }));

    const books = await findAll();

    expect(books).toHaveLength(2);
    expect(books).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: bookOnShelf._id, shelfId: shelf._id, shelf }),
        expect.objectContaining({ _id: bookWithoutShelf._id, shelfId: null, shelf: null }),
      ]),
    );
  });

  it('returns null for a valid id without a matching book', async () => {
    expect(await findById(new mongoose.Types.ObjectId())).toBeNull();
  });

  it('rejects an invalid book id with a typed validation error', async () => {
    await expect(findById('invalid-id')).rejects.toBeInstanceOf(ValidationError);
  });
});
