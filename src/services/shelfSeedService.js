import { seedShelves } from '../repositories/shelfRepository.js';

const defaultShelves = [
  { code: 'A02', genre: 'Romaner' },
  { code: 'A03', genre: 'Unge og romaner' },
  { code: 'A04', genre: 'Krimier' },
  { code: 'B01', genre: 'Natur og fagbøger' },
  { code: 'C02', genre: 'Mad og håndværk' },
  { code: 'D01', genre: 'Børnebøger' },
];

export async function seedDefaultShelves() {
  await seedShelves(defaultShelves);
}
