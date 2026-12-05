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

export async function findById(id, { includeSessionVersion = false } = {}) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid user id');
  const user = await User.findById(id);
  if (!user || !includeSessionVersion) return toUser(user);
  return { ...toUser(user), sessionVersion: user.sessionVersion };
}

// save() is used instead of updateOne, so the model's rule that the global admin
// must keep the admin role is still checked.
export async function updateRole(id, role) {
  if (!mongoose.isObjectIdOrHexString(id)) throw new ValidationError('Invalid user id');
  const user = await User.findById(id);
  if (!user) return null;

  user.role = role;
  try {
    await user.save();
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      throw new ValidationError('Invalid user data');
    }
    throw error;
  }
  return toUser(user);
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
  return user
    ? { ...toUser(user), passwordHash: user.passwordHash, sessionVersion: user.sessionVersion }
    : null;
}

export async function savePasswordReset(email, tokenHash, expiresAt) {
  const user = await User.findOneAndUpdate(
    emailFilter(email),
    { $set: { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: expiresAt } },
    { projection: { email: 1 } },
  );
  return user?.email ?? null;
}

function activePasswordReset(tokenHash, now) {
  return { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { $gt: now } };
}

export async function findActivePasswordReset(tokenHash, now) {
  return User.findOne(activePasswordReset(tokenHash, now)).select('_id +passwordHash');
}

export async function consumePasswordReset({ userId, tokenHash, now, passwordHash }) {
  const result = await User.updateOne(
    { _id: userId, ...activePasswordReset(tokenHash, now) },
    {
      $set: { passwordHash },
      $unset: { passwordResetTokenHash: '', passwordResetExpiresAt: '' },
      $inc: { sessionVersion: 1 },
    },
    { runValidators: true },
  );
  return result.matchedCount === 1;
}

// Sorted by name with Danish collation, so æ, ø and å come last. The password hash and
// reset fields are never selected, and full documents keep the global admin's role correct.
const nameCollation = { locale: 'da', strength: 2, caseFirst: 'off' };

export async function findAll() {
  const users = await User.find().collation(nameCollation).sort({ name: 1, _id: 1 });
  return users.map(toUser);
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
