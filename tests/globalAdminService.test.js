import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import { seedGlobalAdmin } from '../src/services/globalAdminService.js';

const { admins, hashPassword } = vi.hoisted(() => ({
  admins: [],
  hashPassword: vi.fn(),
}));

function adminProfile({ name, email, role, isGlobalAdmin }) {
  return { name, email, role, isGlobalAdmin };
}

vi.mock('../src/security/passwordHash.js', () => ({ hashPassword }));

vi.mock('../src/repositories/userRepository.js', () => ({
  findGlobalAdmin: async () => (admins.length ? adminProfile(admins[0]) : null),
  ensureGlobalAdmin: async (input) => {
    const admin = { ...input, role: 'admin', isGlobalAdmin: true };
    admins.push(admin);
    return adminProfile(admin);
  },
}));

function adminEnv(overrides) {
  return {
    GLOBAL_ADMIN_NAME: ' Test Admin ',
    GLOBAL_ADMIN_EMAIL: ' admin@example.test ',
    GLOBAL_ADMIN_PASSWORD: ` ${randomBytes(24).toString('hex')} `,
    ...overrides,
  };
}

describe('seedGlobalAdmin', () => {
  beforeEach(() => {
    admins.length = 0;
    hashPassword.mockReset();
  });

  // ASSUMPTION: Completely blank configuration keeps local startup available.
  it('skips seeding when all settings are blank', async () => {
    const result = await seedGlobalAdmin({
      GLOBAL_ADMIN_NAME: '',
      GLOBAL_ADMIN_EMAIL: '',
      GLOBAL_ADMIN_PASSWORD: '',
    });

    expect(result).toBeNull();
    expect(admins).toEqual([]);
  });

  // ASSUMPTION: Partially configured seeding is a startup error.
  it('rejects partial configuration without creating an admin', async () => {
    const env = adminEnv({ GLOBAL_ADMIN_NAME: '' });

    await expect(seedGlobalAdmin(env)).rejects.toBeInstanceOf(ValidationError);
    expect(admins).toEqual([]);
  });

  it('rejects a malformed email address without creating an admin', async () => {
    const env = adminEnv({ GLOBAL_ADMIN_EMAIL: 'invalid email' });

    await expect(seedGlobalAdmin(env)).rejects.toBeInstanceOf(ValidationError);
    expect(admins).toEqual([]);
  });

  it.each([
    ['GLOBAL_ADMIN_NAME', 'a'.repeat(101)],
    ['GLOBAL_ADMIN_EMAIL', `${'a'.repeat(243)}@example.test`],
  ])('rejects an overlong %s without creating an admin', async (key, value) => {
    const env = adminEnv({ [key]: value });

    await expect(seedGlobalAdmin(env)).rejects.toBeInstanceOf(ValidationError);
    expect(admins).toEqual([]);
  });

  it('creates an admin with trimmed profile data and a hash of the exact password', async () => {
    const env = adminEnv();
    const digest = randomBytes(64).toString('hex');
    hashPassword.mockImplementation(async (password) => {
      if (password !== env.GLOBAL_ADMIN_PASSWORD) throw new Error('Password changed');
      return digest;
    });

    const result = await seedGlobalAdmin(env);

    expect(result).toEqual({
      name: 'Test Admin',
      email: 'admin@example.test',
      role: 'admin',
      isGlobalAdmin: true,
    });
    expect(admins).toEqual([{ ...result, passwordHash: digest }]);
  });

  // ASSUMPTION: Changes to the seed settings do not replace an existing admin.
  it('retains an existing global admin when the seed settings change', async () => {
    const existing = {
      name: 'Existing Admin',
      email: 'existing@example.test',
      role: 'admin',
      isGlobalAdmin: true,
      passwordHash: randomBytes(64).toString('hex'),
    };
    admins.push(existing);
    hashPassword.mockRejectedValue(new Error('The existing password should be retained'));

    expect(await seedGlobalAdmin(adminEnv())).toEqual(adminProfile(existing));
    expect(admins).toEqual([existing]);
  });
});
