import { findAll } from '../repositories/shelfRepository.js';

export async function listShelves() {
  const shelves = await findAll();
  return shelves.map(({ _id, code, genre }) => ({ id: _id.toString(), code, genre }));
}
