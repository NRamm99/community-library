import { UnauthorizedError, ValidationError } from '../errors/index.js';
import { findByEmailWithPasswordHash, findById } from '../repositories/userRepository.js';
import { dummyPasswordHash, verifyPassword } from '../security/passwordHash.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicProfile({ _id, name, role }) {
  return { id: _id.toString(), name, role };
}

export async function login(credentials) {
  const { email, password } = credentials ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || password.length === 0) {
    throw new ValidationError('Email and password are required');
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.length > 254 || !emailPattern.test(normalizedEmail)) {
    throw new ValidationError('Invalid email');
  }

  const user = await findByEmailWithPasswordHash(normalizedEmail);
  const matches = await verifyPassword(password, user?.passwordHash ?? dummyPasswordHash);
  if (!user || !matches) throw new UnauthorizedError('Invalid email or password');
  return publicProfile(user);
}

export async function getCurrentUser(userId) {
  if (!userId) throw new UnauthorizedError('Authentication required');

  const user = await findById(userId);
  if (!user) throw new UnauthorizedError('Authentication required');
  return publicProfile(user);
}
