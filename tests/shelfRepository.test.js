import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import { Shelf } from '../src/models/shelf.js';
import { findAll, findByCode, findById, seedShelves } from '../src/repositories/shelfRepository.js';
import { seedDefaultShelves } from '../src/services/shelfSeedService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('shelf repository and default seed', () => {
  const getConnection = useTestDatabase();

  it('persists a shelf with its normalized code and trimmed genre', async () => {
    // ASSUMPTION: Shelf codes are case-insensitive and stored in uppercase.
    const shelf = await Shelf.create({ code: ' a02 ', genre: ' Romaner ' });
    const persisted = await getConnection().db.collection('shelves').findOne({ _id: shelf._id });

    expect(persisted).toMatchObject({ code: 'A02', genre: 'Romaner' });
  });

  it('finds a shelf by id', async () => {
    const shelf = await Shelf.create({ code: 'A02', genre: 'Romaner' });

    expect(await findById(shelf._id.toHexString())).toEqual({
      _id: shelf._id,
      code: 'A02',
      genre: 'Romaner',
    });
  });

  it('finds a shelf by a normalized code', async () => {
    // ASSUMPTION: Shelf codes are case-insensitive and surrounding whitespace is ignored.
    const shelf = await Shelf.create({ code: 'A02', genre: 'Romaner' });

    expect(await findByCode(' a02 ')).toEqual({
      _id: shelf._id,
      code: 'A02',
      genre: 'Romaner',
    });
  });

  it('lists shelves in shelf code order', async () => {
    await Shelf.create([
      { code: 'B01', genre: 'Natur' },
      { code: 'A02', genre: 'Romaner' },
    ]);

    expect((await findAll()).map(({ code }) => code)).toEqual(['A02', 'B01']);
  });

  it('returns null when a shelf id does not exist', async () => {
    expect(await findById(new Types.ObjectId())).toBeNull();
  });

  it('returns null when a shelf code does not exist', async () => {
    expect(await findByCode('A02')).toBeNull();
  });

  it('rejects an invalid shelf id', async () => {
    await expect(findById('invalid-id')).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a non-string shelf code', async () => {
    await expect(findByCode({ code: 'A02' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('enforces uniqueness of normalized shelf codes', async () => {
    await Shelf.init();
    await Shelf.create({ code: 'A02', genre: 'Romaner' });

    await expect(Shelf.create({ code: ' a02 ', genre: 'Andet' })).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('seeds the six shelf code and genre pairs shown in the mockups', async () => {
    await seedDefaultShelves();

    expect((await findAll()).map(({ code, genre }) => ({ code, genre }))).toEqual([
      { code: 'A02', genre: 'Romaner' },
      { code: 'A03', genre: 'Unge og romaner' },
      { code: 'A04', genre: 'Krimier' },
      { code: 'B01', genre: 'Natur og fagbøger' },
      { code: 'C02', genre: 'Mad og håndværk' },
      { code: 'D01', genre: 'Børnebøger' },
    ]);
  });

  it('stores each seed shelf code only once after concurrent and repeated seeds', async () => {
    await Promise.all([seedDefaultShelves(), seedDefaultShelves()]);
    await seedDefaultShelves();

    expect((await findAll()).map(({ code }) => code)).toEqual([
      'A02',
      'A03',
      'A04',
      'B01',
      'C02',
      'D01',
    ]);
  });

  it('preserves the identity and genre of an existing shelf when seeding', async () => {
    // ASSUMPTION: Startup adds missing shelves and preserves existing shelf configuration.
    await seedShelves([{ code: ' a02 ', genre: 'Danske romaner' }]);
    const original = await findByCode('A02');
    await seedDefaultShelves();

    expect(await findByCode('A02')).toEqual(original);
    expect(original).toMatchObject({ code: 'A02', genre: 'Danske romaner' });
  });
});
