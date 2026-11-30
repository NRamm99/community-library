import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, isPasswordHash } from '../src/security/passwordHash.js';

describe('hashPassword', () => {
  it('encodes the scrypt parameters, salt, and derived key', async () => {
    const password = randomUUID();
    const hash = await hashPassword(password);

    expect(hash).toMatch(/^scrypt\$32768\$8\$3\$[0-9a-f]{32}\$[0-9a-f]{128}$/);

    const [, , , , encodedSalt, encodedKey] = hash.split('$');
    const expectedKey = scryptSync(password, Buffer.from(encodedSalt, 'hex'), 64, {
      N: 32768,
      r: 8,
      p: 3,
      maxmem: 64 * 1024 * 1024,
    });
    expect(encodedKey).toBe(expectedKey.toString('hex'));
  });

  it('does not include the original password', async () => {
    const password = randomUUID();
    expect(await hashPassword(password)).not.toContain(password);
  });

  it('uses a fresh salt when hashing the same password twice', async () => {
    const password = randomUUID();
    const firstHash = await hashPassword(password);
    const secondHash = await hashPassword(password);

    expect(firstHash.split('$')[4]).not.toBe(secondHash.split('$')[4]);
  });
});

describe('isPasswordHash', () => {
  it('recognizes the stored scrypt format', () => {
    const salt = randomBytes(16).toString('hex');
    const key = randomBytes(64).toString('hex');
    const encoded = ['scrypt', '32768', '8', '3', salt, key].join('$');

    expect(isPasswordHash(encoded)).toBe(true);
  });

  it('rejects values outside the stored scrypt format', () => {
    const salt = randomBytes(16).toString('hex');
    const key = randomBytes(64).toString('hex');

    expect(isPasswordHash(randomUUID())).toBe(false);
    expect(isPasswordHash(undefined)).toBe(false);
    expect(isPasswordHash(['scrypt', '32768', '8', '3', salt, key.slice(1)].join('$'))).toBe(false);
    expect(isPasswordHash(['scrypt', '16384', '8', '3', salt, key].join('$'))).toBe(false);
  });
});
