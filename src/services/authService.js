import { UnauthorizedError, ValidationError } from '../errors/index.js';
import { findByEmailWithPasswordHash, findById } from '../repositories/userRepository.js';
import { normalizeEmail } from '../security/normalizeEmail.js';
import { dummyPasswordHash, verifyPassword } from '../security/passwordHash.js';

function publicProfile({ _id, name, role }) {
  return { id: _id.toString(), name, role };
}

export async function login(credentials) {
  const { profile } = await authenticateForSession(credentials);
  return profile;
}

export async function authenticateForSession(credentials) {
  const { email, password } = credentials ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || password.length === 0) {
    throw new ValidationError('Email and password are required');
  }

  const user = await findByEmailWithPasswordHash(normalizeEmail(email));
  const matches = await verifyPassword(password, user?.passwordHash ?? dummyPasswordHash);
  if (!user || !matches) throw new UnauthorizedError('Invalid email or password');
  return { profile: publicProfile(user), sessionVersion: user.sessionVersion ?? 0 };
}

export async function getCurrentUser(userId, sessionVersion = 0) {
  if (!userId) throw new UnauthorizedError('Authentication required');

  const user = await findById(userId, { includeSessionVersion: true });
  if (!user || (user.sessionVersion ?? 0) !== sessionVersion) {
    throw new UnauthorizedError('Authentication required');
  }
  return publicProfile(user);
}
