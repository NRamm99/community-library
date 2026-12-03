import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '../src/errors/index.js';
import { findById } from '../src/repositories/bookRepository.js';
import { getBook } from '../src/services/bookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findById: vi.fn(),
  findByStatuses: vi.fn(),
}));

const bookId = '65f0c0ffee0000000000abcd';

function storedBook(overrides = {}) {
  return {
    _id: { toString: () => bookId },
    title: 'Havet imellem os',
    author: 'Alma Beck',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    publicationYear: 2023,
    description: 'En roman.',
    coverUrl: 'https://example.test/cover.jpg',
    status: 'on_loan',
    shelf: { code: 'A02', genre: 'Romaner' },
    // Fields that must never leave the service.
    shelfId: 'internal',
    __v: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('getBook', () => {
  it('returns the details of a book', async () => {
    findById.mockResolvedValue(storedBook());

    expect(await getBook({ bookId, role: 'user' })).toEqual({
      id: bookId,
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: 2023,
      description: 'En roman.',
      coverUrl: 'https://example.test/cover.jpg',
      status: 'on_loan',
      shelf: { code: 'A02', genre: 'Romaner' },
    });
  });

  it('returns null for the optional details that are not registered', async () => {
    findById.mockResolvedValue(
      storedBook({
        publicationYear: undefined,
        description: undefined,
        coverUrl: undefined,
        shelf: null,
      }),
    );

    expect(await getBook({ bookId, role: 'user' })).toMatchObject({
      publicationYear: null,
      description: null,
      coverUrl: null,
      shelf: null,
    });
  });

  it('throws NotFoundError when the book does not exist', async () => {
    findById.mockResolvedValue(null);

    await expect(getBook({ bookId, role: 'user' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each(['user', 'volunteer'])(
    'throws NotFoundError for a lost book when the role is %s',
    async (role) => {
      findById.mockResolvedValue(storedBook({ status: 'lost' }));

      await expect(getBook({ bookId, role })).rejects.toBeInstanceOf(NotFoundError);
    },
  );

  it('returns a lost book to an admin', async () => {
    findById.mockResolvedValue(storedBook({ status: 'lost' }));

    expect(await getBook({ bookId, role: 'admin' })).toMatchObject({ status: 'lost' });
  });
});
