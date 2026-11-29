import { ValidationError } from '../errors/index.js';
import { ensureGlobalAdmin, findGlobalAdmin } from '../repositories/userRepository.js';
import { hashPassword } from '../security/passwordHash.js';

export async function seedGlobalAdmin(env = process.env) {
  const name = env.GLOBAL_ADMIN_NAME?.trim() ?? '';
  const email = env.GLOBAL_ADMIN_EMAIL?.trim() ?? '';
  const password = env.GLOBAL_ADMIN_PASSWORD ?? '';
  const hasPassword = password.trim().length > 0;

  if (!name && !email && !hasPassword) return null;
  if (!name || !email || !hasPassword) {
    throw new ValidationError(
      'Set GLOBAL_ADMIN_NAME, GLOBAL_ADMIN_EMAIL and GLOBAL_ADMIN_PASSWORD together',
    );
  }
  if (name.length > 100) {
    throw new ValidationError('GLOBAL_ADMIN_NAME must not exceed 100 characters');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('GLOBAL_ADMIN_EMAIL must be a valid email address');
  }

  const existing = await findGlobalAdmin();
  if (existing) return existing;

  const passwordHash = await hashPassword(password);
  return ensureGlobalAdmin({ name, email, passwordHash });
}
