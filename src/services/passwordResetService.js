import { createHash, randomBytes } from 'node:crypto';
import { ValidationError } from '../errors/index.js';
import {
  consumePasswordReset,
  findActivePasswordReset,
  savePasswordReset,
} from '../repositories/userRepository.js';
import { normalizeEmail } from '../security/normalizeEmail.js';
import { hashPassword, verifyPassword } from '../security/passwordHash.js';

const tokenLifetime = 60 * 60 * 1000;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const invalidTokenMessage = 'Invalid or expired reset token';

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createPasswordResetService({ mailer, origin, now = Date.now }) {
  const resetPage = new URL('/reset-password', origin);
  if (
    !['http:', 'https:'].includes(resetPage.protocol) ||
    resetPage.username ||
    resetPage.password
  ) {
    throw new Error('Invalid password reset origin');
  }

  async function forgotPassword(input) {
    const email = normalizeEmail(input?.email);
    const token = randomBytes(32).toString('base64url');
    const recipient = await savePasswordReset(
      email,
      hashToken(token),
      new Date(now() + tokenLifetime),
    );
    if (recipient) mailer.send({ to: recipient, resetUrl: `${resetPage.href}#token=${token}` });
    return { message: 'If the email address exists, a reset link has been sent.' };
  }

  async function resetPassword(input) {
    const { token, newPassword } = input ?? {};
    if (typeof token !== 'string' || !tokenPattern.test(token)) {
      throw new ValidationError(invalidTokenMessage);
    }

    const passwordLength = typeof newPassword === 'string' ? [...newPassword].length : 0;
    if (passwordLength < 8 || passwordLength > 128) {
      throw new ValidationError('Password must be between 8 and 128 characters');
    }

    const tokenHash = hashToken(token);
    const user = await findActivePasswordReset(tokenHash, new Date(now()));
    if (!user) throw new ValidationError(invalidTokenMessage);
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw new ValidationError('New password must differ from the current password');
    }

    const passwordHash = await hashPassword(newPassword);
    const consumed = await consumePasswordReset({
      userId: user._id,
      tokenHash,
      now: new Date(now()),
      passwordHash,
    });
    if (!consumed) throw new ValidationError(invalidTokenMessage);
    return { message: 'Password has been reset.' };
  }

  return { forgotPassword, resetPassword };
}
