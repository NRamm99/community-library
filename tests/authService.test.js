import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as authService from '../src/services/authService.js';
import { UnauthorizedError, ValidationError } from '../src/errors/index.js';
import { findByEmailWithPasswordHash, findById } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';

vi.mock('../src/repositories/userRepository.js', () => ({
  findByEmailWithPasswordHash: vi.fn(),
  findById: vi.fn(),
}));

const id = '507f1f77bcf86cd799439011';
const profile = { id, name: 'Test Member', role: 'volunteer' };
const member = { _id: id, name: profile.name, role: profile.role, email: 'member@example.test' };

describe('authService', () => {
  it('authenticates an account and returns only the public profile', async () => {
    const password = randomUUID();
    findByEmailWithPasswordHash.mockResolvedValueOnce({
      ...member,
      passwordHash: await hashPassword(password),
    });
    await expect(authService.login({ email: member.email, password })).resolves.toEqual(profile);
  });

  it('rejects a wrong password and an unknown email with the same error', async () => {
    findByEmailWithPasswordHash
      .mockResolvedValueOnce({ ...member, passwordHash: await hashPassword(randomUUID()) })
      .mockResolvedValueOnce(null);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = authService.login({ email: member.email, password: randomUUID() });
      await expect(result).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(result).rejects.toThrow('Invalid email or password');
    }
  });

  it.each([undefined, {}, { email: {} }, { email: 'a'.repeat(255), password: randomUUID() }])(
    'rejects invalid credentials as validation errors',
    async (credentials) => {
      await expect(authService.login(credentials)).rejects.toBeInstanceOf(ValidationError);
    },
  );

  it('returns the profile for an existing session user', async () => {
    findById.mockResolvedValueOnce(member);
    await expect(authService.getCurrentUser(id)).resolves.toEqual(profile);
  });

  it('rejects a session whose user no longer exists', async () => {
    findById.mockResolvedValueOnce(null);
    await expect(authService.getCurrentUser(id)).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
