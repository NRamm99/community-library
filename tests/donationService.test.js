import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import * as donationRepository from '../src/repositories/donationRepository.js';
import { createDonation } from '../src/services/donationService.js';

vi.mock('../src/repositories/donationRepository.js', () => ({ create: vi.fn() }));

const donorId = new Types.ObjectId().toString();
const createdAt = new Date('2026-12-04T10:00:00Z');

function input(overrides = {}) {
  return {
    title: 'Brev til en ø',
    author: 'Iben Vang',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  donationRepository.create.mockImplementation(async (fields) => ({
    _id: new Types.ObjectId(),
    ...fields,
    status: 'pending',
    createdAt,
  }));
});

describe('createDonation', () => {
  it('returns the saved donation as pending and without the donor', async () => {
    const donation = await createDonation({ input: input(), donorId });

    expect(donation).toEqual({
      id: expect.any(String),
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: null,
      description: null,
      coverUrl: null,
      status: 'pending',
      createdAt,
    });
  });

  it('saves only the book fields, the donor and no status from the input', async () => {
    await createDonation({ input: input({ status: 'approved', donor: 'someone' }), donorId });

    const [fields] = donationRepository.create.mock.calls[0];
    expect(fields).toEqual({
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: null,
      description: null,
      coverUrl: null,
      donor: donorId,
    });
  });

  it('accepts the current year and a cover from Open Library', async () => {
    const year = new Date().getFullYear();
    const coverUrl = 'https://covers.openlibrary.org/b/id/1-M.jpg';

    const donation = await createDonation({
      input: input({ publicationYear: year, coverUrl }),
      donorId,
    });

    expect(donation).toMatchObject({ publicationYear: year, coverUrl });
  });

  it('lists the missing fields in the order of the form', async () => {
    await expect(createDonation({ input: { type: 'fiction' }, donorId })).rejects.toThrow(
      new ValidationError('Missing required fields: title, author, genre, ageGroup'),
    );
  });

  it.each([null, undefined, 'text', []])('rejects %j as donation data', async (value) => {
    await expect(createDonation({ input: value, donorId })).rejects.toThrow(
      new ValidationError('Invalid donation data'),
    );
  });

  it('treats a cover URL with only spaces as no cover', async () => {
    const donation = await createDonation({ input: input({ coverUrl: '   ' }), donorId });

    expect(donation.coverUrl).toBeNull();
  });

  it('rejects a cover URL over 500 characters', async () => {
    const coverUrl = `https://example.test/${'a'.repeat(500)}`;

    await expect(createDonation({ input: input({ coverUrl }), donorId })).rejects.toThrow(
      new ValidationError('coverUrl must not exceed 500 characters'),
    );
  });
});
