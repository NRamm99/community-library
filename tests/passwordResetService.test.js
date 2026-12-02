import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/errors/index.js';
import { createPasswordResetService } from '../src/services/passwordResetService.js';
import { createDummyMailer } from '../src/services/dummyMailer.js';
import {
  consumePasswordReset,
  findActivePasswordReset,
  savePasswordReset,
} from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';

vi.mock('../src/repositories/userRepository.js', () => ({
  consumePasswordReset: vi.fn(),
  findActivePasswordReset: vi.fn(),
  savePasswordReset: vi.fn(),
}));

describe('password reset service', () => {
  const origin = 'https://library.example.test';
  const now = 1_800_000_000_000;
  const email = 'member@example.test';
  let mailer;
  let service;

  beforeEach(() => {
    vi.resetAllMocks();
    mailer = createDummyMailer();
    service = createPasswordResetService({ mailer, origin, now: () => now });
  });

  it('uses the hash and fixed expiry for storage and puts the raw token in the mail link', async () => {
    savePasswordReset.mockResolvedValueOnce(email);
    await service.forgotPassword({ email: ` ${email.toUpperCase()} ` });
    const { hash } = new URL(mailer.latest().resetUrl);
    const token = new URLSearchParams(hash.slice(1)).get('token');
    expect(savePasswordReset.mock.calls).toEqual([
      [email, createHash('sha256').update(token).digest('hex'), new Date(now + 3_600_000)],
    ]);
  });

  it('returns the same result for unknown email and leaves the mailbox empty', async () => {
    savePasswordReset.mockResolvedValueOnce(null);
    const unknownResult = await service.forgotPassword({ email });
    expect(mailer.latest()).toBeNull();
    savePasswordReset.mockResolvedValueOnce(email);
    expect(await service.forgotPassword({ email })).toEqual(unknownResult);
  });

  it.each([
    [() => ({}), () => randomUUID()],
    [() => randomBytes(32).toString('base64url'), () => 'x'.repeat(129)],
  ])('rejects malformed or oversized input without looking up a token', async (token, password) => {
    await expect(
      service.resetPassword({ token: token(), newPassword: password() }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(findActivePasswordReset).not.toHaveBeenCalled();
  });

  it('reports an invalid token when the final update does not match', async () => {
    const token = randomBytes(32).toString('base64url');
    findActivePasswordReset.mockResolvedValueOnce({
      _id: randomUUID(),
      passwordHash: await hashPassword(randomUUID()),
    });
    consumePasswordReset.mockResolvedValueOnce(false);
    await expect(service.resetPassword({ token, newPassword: randomUUID() })).rejects.toMatchObject(
      {
        status: 400,
        message: 'Invalid or expired reset token',
      },
    );
  });

  it('uses a fresh expiry cutoff when consuming the token', async () => {
    const token = randomBytes(32).toString('base64url');
    const resetTime = vi
      .fn()
      .mockReturnValueOnce(now)
      .mockReturnValueOnce(now + 100);
    service = createPasswordResetService({ mailer, origin, now: resetTime });
    findActivePasswordReset.mockResolvedValueOnce({
      _id: randomUUID(),
      passwordHash: await hashPassword(randomUUID()),
    });
    consumePasswordReset.mockResolvedValueOnce(true);

    await expect(service.resetPassword({ token, newPassword: randomUUID() })).resolves.toEqual({
      message: 'Password has been reset.',
    });
    expect(findActivePasswordReset.mock.calls[0][1]).toEqual(new Date(now));
    expect(consumePasswordReset.mock.calls[0][0].now).toEqual(new Date(now + 100));
  });
});
