import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Shelf } from '../models/shelf.js';

function normalizeCode(code) {
  if (typeof code !== 'string' || !code.trim()) throw new ValidationError('Invalid shelf code');
  return code.trim().toUpperCase();
}

export async function findById(id, { session } = {}) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid shelf id');
  return Shelf.findById(id, 'code genre', { session }).lean();
}

export async function findByCode(code) {
  return Shelf.findOne({ code: normalizeCode(code) })
    .select('code genre')
    .lean();
}

export async function findAll() {
  return Shelf.find().select('code genre').sort({ code: 1 }).lean();
}

export async function seedShelves(shelves) {
  await Shelf.init();

  for (const { code, genre } of shelves) {
    await Shelf.updateOne(
      { code: normalizeCode(code) },
      { $setOnInsert: { genre } },
      { upsert: true, runValidators: true },
    );
  }
}
