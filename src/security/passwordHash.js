import { randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const saltLength = 16;
const keyLength = 64;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const hashPrefix = ['scrypt', scryptOptions.N, scryptOptions.r, scryptOptions.p, ''].join('$');
const hashSuffix = new RegExp(`^[0-9a-f]{${saltLength * 2}}\\$[0-9a-f]{${keyLength * 2}}$`);

export async function hashPassword(password) {
  const salt = randomBytes(saltLength);
  const key = await deriveKey(password, salt, keyLength, scryptOptions);
  return hashPrefix + salt.toString('hex') + '$' + key.toString('hex');
}

export function isPasswordHash(value) {
  return (
    typeof value === 'string' &&
    value.startsWith(hashPrefix) &&
    hashSuffix.test(value.slice(hashPrefix.length))
  );
}
