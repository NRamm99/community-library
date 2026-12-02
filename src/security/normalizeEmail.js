import { ValidationError } from '../errors/index.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email) {
  if (typeof email !== 'string') throw new ValidationError('Invalid email');
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !emailPattern.test(normalized)) {
    throw new ValidationError('Invalid email');
  }
  return normalized;
}
