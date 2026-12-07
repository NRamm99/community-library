import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors/index.js';
import { updateDetails } from '../src/repositories/bookRepository.js';
import { updateBook } from '../src/services/adminBookService.js';

vi.mock('../src/repositories/bookRepository.js', () => ({
  findAll: vi.fn(),
  updateDetails: vi.fn(),
}));

const bookId = '65f0c0ffee0000000000abcd';
const newCover = 'https://example.test/new-cover.jpg';

beforeEach(() => {
  vi.resetAllMocks();
  updateDetails.mockImplementation(async (id, fields) =>
    id === bookId
      ? {
          _id: bookId,
          title: 'Havet imellem os',
          author: 'Alma Beck',
          genre: 'Roman',
          type: 'fiction',
          ageGroup: 'Voksne',
          status: 'on_loan',
          shelf: null,
          coverUrl: 'https://example.test/old.jpg',
          ...fields,
        }
      : null,
  );
});

describe('updateBook cover', () => {
  it('returns the book with the new cover address', async () => {
    const book = await updateBook({ bookId, input: { coverUrl: newCover } });

    expect(book.coverUrl).toBe(newCover);
    expect(updateDetails).toHaveBeenCalledWith(bookId, { coverUrl: newCover });
  });

  it('trims the cover address before saving it', async () => {
    const book = await updateBook({ bookId, input: { coverUrl: `  ${newCover}  ` } });

    expect(book.coverUrl).toBe(newCover);
  });

  it('saves the cover together with other editable fields', async () => {
    const book = await updateBook({ bookId, input: { title: 'Ny titel', coverUrl: newCover } });

    expect(book).toMatchObject({ title: 'Ny titel', coverUrl: newCover });
  });

  it('throws NotFoundError when the book does not exist', async () => {
    await expect(
      updateBook({ bookId: '65f0c0ffee0000000000abce', input: { coverUrl: newCover } }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each([
    ['an http address', 'http://example.test/cover.jpg'],
    ['an ftp address', 'ftp://example.test/cover.jpg'],
    ['a javascript address', 'javascript:alert(1)'],
    ['a data address', 'data:image/png;base64,AAAA'],
    ['plain text', 'not a url'],
    ['an address without protocol', 'example.test/cover.jpg'],
    ['an empty string', ''],
    ['a blank string', '   '],
    ['an address over 500 characters', `https://example.test/${'a'.repeat(500)}`],
    // ASSUMPTION: the cover can be replaced but not removed, so null is rejected.
    ['null', null],
    ['a number', 12],
    ['an object', { $ne: null }],
    ['an array', [newCover]],
  ])('rejects %s without saving anything', async (_label, coverUrl) => {
    await expect(updateBook({ bookId, input: { coverUrl } })).rejects.toBeInstanceOf(
      ValidationError,
    );

    expect(updateDetails).not.toHaveBeenCalled();
  });
});
