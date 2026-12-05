import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ConflictError, ValidationError } from '../src/errors/index.js';
import { User } from '../src/models/user.js';
import {
  create,
  ensureGlobalAdmin,
  findByEmail,
  findById,
  findGlobalAdmin,
  updateRole,
} from '../src/repositories/userRepository.js';
import { useTestDatabase } from './helpers/testDatabase.js';

function userFields(overrides = {}) {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = randomBytes(64).toString('hex');
  return {
    name: 'Test Member',
    email: `${randomUUID()}@example.test`,
    passwordHash: `scrypt$32768$8$3$${salt}$${derivedKey}`,
    ...overrides,
  };
}

describe('userRepository', () => {
  const getConnection = useTestDatabase();

  it('stores the password hash and returns a safe user from create', async () => {
    const fields = userFields();
    const user = await create(fields);
    const saved = await getConnection().db.collection('users').findOne({ _id: user._id });

    expect(user).toEqual({
      _id: saved._id,
      name: fields.name,
      email: fields.email,
      role: 'user',
      isGlobalAdmin: false,
    });
    expect(saved.passwordHash).toBe(fields.passwordHash);
  });

  it('returns a user by id without the password hash', async () => {
    const user = await create(userFields({ role: 'volunteer' }));

    const found = await findById(user._id.toString());

    expect(found).toEqual(user);
    expect(found).not.toHaveProperty('passwordHash');
  });

  it('looks up a normalized email without returning the password hash', async () => {
    // ASSUMPTION: Email addresses are case-insensitive and trimmed in this application.
    const fields = userFields();
    const user = await create(fields);

    const found = await findByEmail(`  ${fields.email.toUpperCase()}  `);

    expect(found).toEqual(user);
    expect(found).not.toHaveProperty('passwordHash');
  });

  it('returns null for a valid id that does not identify a user', async () => {
    expect(await findById(new Types.ObjectId())).toBeNull();
  });

  it('rejects invalid user ids before querying MongoDB', async () => {
    await expect(findById('invalid-id')).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a non-string email lookup', async () => {
    await expect(findByEmail({ email: 'member@example.test' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('rejects duplicate email addresses after normalization', async () => {
    const fields = userFields();
    const first = await create(fields);

    await expect(create(userFields({ email: fields.email.toUpperCase() }))).rejects.toBeInstanceOf(
      ConflictError,
    );
    const savedUsers = await getConnection().db.collection('users').find().toArray();
    expect(savedUsers.map(({ _id }) => _id)).toEqual([first._id]);
  });

  it('rejects a password hash field containing an unhashed value', async () => {
    await expect(create(userFields({ passwordHash: randomUUID() }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await getConnection().db.collection('users').countDocuments()).toBe(0);
  });

  it('rejects a role outside the supported roles', async () => {
    await expect(create(userFields({ role: 'invalid-role' }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await getConnection().db.collection('users').countDocuments()).toBe(0);
  });

  it('ignores a global admin flag supplied to ordinary account creation', async () => {
    const user = await create(userFields({ isGlobalAdmin: true }));
    expect(user.isGlobalAdmin).toBe(false);
    expect(await findGlobalAdmin()).toBeNull();
  });

  it('returns the same global admin when two seed requests run concurrently', async () => {
    const [first, second] = await Promise.all([
      ensureGlobalAdmin(userFields()),
      ensureGlobalAdmin(userFields()),
    ]);

    expect(first).toMatchObject({ role: 'admin', isGlobalAdmin: true });
    expect(first).not.toHaveProperty('passwordHash');
    expect(second).toEqual(first);
    expect(await findGlobalAdmin()).toEqual(first);
    expect(
      await getConnection().db.collection('users').countDocuments({ isGlobalAdmin: true }),
    ).toBe(1);
  });

  it('leaves an ordinary account unchanged when its email is used for the global admin', async () => {
    // ASSUMPTION: Seed fails on a collision with a regular account.
    const fields = userFields();
    const user = await create(fields);

    await expect(ensureGlobalAdmin(fields)).rejects.toBeInstanceOf(ConflictError);
    expect(await findById(user._id)).toEqual(user);
    expect(await findGlobalAdmin()).toBeNull();
  });

  it('prevents a global admin from losing its role through a model save', async () => {
    const user = await ensureGlobalAdmin(userFields());
    const document = await User.findById(user._id).select('+passwordHash');
    document.isGlobalAdmin = false;
    document.role = 'volunteer';

    await expect(document.save()).rejects.toMatchObject({ name: 'ValidationError' });
    expect(await findById(user._id)).toEqual(user);
  });

  it('resolves the global admin role from its permanent flag', async () => {
    const user = await ensureGlobalAdmin(userFields());
    await getConnection()
      .db.collection('users')
      .updateOne({ _id: user._id }, { $set: { role: 'user' } });

    expect(await findById(user._id)).toMatchObject({ role: 'admin', isGlobalAdmin: true });
  });

  it('saves a new role and returns the user without the password hash', async () => {
    const user = await create(userFields());

    const updated = await updateRole(user._id.toString(), 'volunteer');

    expect(updated).toEqual({ ...user, role: 'volunteer' });
    expect(updated).not.toHaveProperty('passwordHash');
    const saved = await getConnection().db.collection('users').findOne({ _id: user._id });
    expect(saved.role).toBe('volunteer');
    expect(saved.passwordHash).toMatch(/^scrypt\$/);
  });

  it('returns null when a new role is saved for an id without a user', async () => {
    expect(await updateRole(new Types.ObjectId().toString(), 'admin')).toBeNull();
  });
});
