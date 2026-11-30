import mongoose from 'mongoose';
import { ConflictError, ValidationError } from '../errors/index.js';
import { User } from '../models/user.js';

function toUser(user) {
  if (!user) return null;
  const { _id, name, email, role, isGlobalAdmin } = user;
  return { _id, name, email, role, isGlobalAdmin };
}

async function insertUser(fields) {
  await User.init();

  try {
    return toUser(await User.create(fields));
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      throw new ValidationError('Invalid user data');
    }
    throw error;
  }
}

export async function create({ name, email, passwordHash, role }) {
  try {
    return await insertUser({ name, email, passwordHash, role });
  } catch (error) {
    if (error.code === 11000) throw new ConflictError('A user with this email already exists');
    throw error;
  }
}

export async function findById(id) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid user id');
  return toUser(await User.findById(id));
}

export async function findByEmail(email) {
  return toUser(await User.findOne(emailFilter(email)));
}

function emailFilter(email) {
  if (typeof email !== 'string') throw new ValidationError('Invalid email');
  return { email: email.trim().toLowerCase() };
}

export async function findByEmailWithPasswordHash(email) {
  const user = await User.findOne(emailFilter(email)).select('+passwordHash');
  return user ? { ...toUser(user), passwordHash: user.passwordHash } : null;
}

export async function findGlobalAdmin() {
  return toUser(await User.findOne({ isGlobalAdmin: true }));
}

export async function ensureGlobalAdmin({ name, email, passwordHash }) {
  try {
    return await insertUser({ name, email, passwordHash, role: 'admin', isGlobalAdmin: true });
  } catch (error) {
    if (error.code !== 11000) throw error;

    const existingAdmin = await findGlobalAdmin();
    if (existingAdmin) return existingAdmin;

    throw new ConflictError('The global admin email is already in use');
  }
}
