import { listShelves } from '../services/shelfService.js';

export async function list(_req, res) {
  const shelves = await listShelves();
  res.set('Cache-Control', 'no-store').status(200).json(shelves);
}
