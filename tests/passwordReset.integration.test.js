import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDummyMailer } from '../src/services/dummyMailer.js';
import { create } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const forgotPath = '/api/auth/forgot-password';
const resetPath = '/api/auth/reset-password';
const genericResponse = { message: 'If the email address exists, a reset link has been sent.' };
const invalidToken = { error: 'Invalid or expired reset token' };
const resetOrigin = 'https://library.example.test';

describe('password reset API', () => {
  const getConnection = useTestDatabase();
  const oldPassword = randomUUID();
  const newPassword = randomUUID();
  let app;
  let mailer;
  let member;
  let users;

  beforeEach(async () => {
    mailer = createDummyMailer();
    app = createApp({
      connection: getConnection(),
      sessionSecret: randomBytes(32).toString('hex'),
      mailer,
      passwordResetOrigin: resetOrigin,
    });
    users = getConnection().db.collection('users');
    member = await create({
      name: 'Test Member',
      email: `${randomUUID()}@example.test`,
      passwordHash: await hashPassword(oldPassword),
      role: 'volunteer',
    });
  });

  async function issueToken() {
    await request(app).post(forgotPath).send({ email: member.email }).expect(200, genericResponse);
    const url = new URL(mailer.latest().resetUrl);
    return new URLSearchParams(url.hash.slice(1)).get('token');
  }

  function reset(token, password = newPassword) {
    return request(app).post(resetPath).send({ token, newPassword: password });
  }

  function savedMember() {
    return users.findOne({ _id: member._id });
  }

  it('returns the same response for known and unknown email addresses and stores only a hash', async () => {
    await request(app).get('/dev/mail/latest').expect(404);
    await request(app)
      .post(forgotPath)
      .send({ email: `${randomUUID()}@example.test` })
      .expect(200, genericResponse);
    expect(mailer.latest()).toBeNull();
    expect((await savedMember()).passwordResetTokenHash).toBeUndefined();

    const before = Date.now();
    await request(app)
      .post(forgotPath)
      .send({ email: `  ${member.email.toUpperCase()}  ` })
      .expect(200, genericResponse);
    const message = mailer.latest();
    expect(message.to).toBe(member.email);
    const url = new URL(message.resetUrl);
    expect(url.origin + url.pathname + url.search).toBe(`${resetOrigin}/reset-password`);
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/);

    const saved = await savedMember();
    expect(saved.passwordResetTokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(saved.passwordResetExpiresAt.getTime()).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(saved.passwordResetExpiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3_600_000);
    expect(JSON.stringify(saved)).not.toContain(token);
  });

  it('rejects invalid email input without issuing a token', async () => {
    await request(app).post(forgotPath).send({ email: {} }).expect(400, { error: 'Invalid email' });
    expect(mailer.latest()).toBeNull();
    expect((await savedMember()).passwordResetTokenHash).toBeUndefined();
  });

  it('changes the password, clears the token and invalidates earlier sessions', async () => {
    await users.updateOne({ _id: member._id }, { $unset: { sessionVersion: '' } });
    const signedIn = request.agent(app);
    const credentials = { email: member.email, password: oldPassword };
    const profile = { id: member._id.toString(), name: member.name, role: member.role };
    await signedIn.post('/api/auth/login').send(credentials).expect(200, profile);
    await signedIn.get('/api/auth/me').expect(200, profile);
    const token = await issueToken();

    await reset(token).expect(200, { message: 'Password has been reset.' });
    await signedIn.get('/api/auth/me').expect(401, { error: 'Authentication required' });
    await signedIn.post('/api/auth/login').send(credentials).expect(401);
    await signedIn
      .post('/api/auth/login')
      .send({ email: member.email, password: newPassword })
      .expect(200, profile);
    await signedIn.get('/api/auth/me').expect(200, profile);
    const saved = await savedMember();
    expect(saved.sessionVersion).toBe(1);
    expect(saved.passwordResetTokenHash).toBeUndefined();
    expect(saved.passwordResetExpiresAt).toBeUndefined();

    await reset(token, randomUUID()).expect(400, invalidToken);
    expect((await savedMember()).passwordHash).toBe(saved.passwordHash);
  });

  it('rejects an expired token without changing the user', async () => {
    const token = await issueToken();
    await users.updateOne(
      { _id: member._id },
      { $set: { passwordResetExpiresAt: new Date(Date.now() - 1) } },
    );
    const saved = await savedMember();
    await reset(token).expect(400, invalidToken);
    expect(await savedMember()).toEqual(saved);
  });

  it('rejects an unknown token without changing the user', async () => {
    const saved = await savedMember();
    await reset(randomBytes(32).toString('base64url')).expect(400, invalidToken);
    expect(await savedMember()).toEqual(saved);
  });

  it('replaces the token on each new request', async () => {
    const first = await issueToken();
    const second = await issueToken();
    expect(second).not.toBe(first);
    await reset(first).expect(400, invalidToken);
    await reset(second).expect(200);
  });

  it.each([
    ['too short', () => randomUUID().slice(0, 7), 'Password must be between 8 and 128 characters'],
    [
      'the current password',
      () => oldPassword,
      'New password must differ from the current password',
    ],
  ])('keeps the token valid when the new password is %s', async (_label, password, error) => {
    const token = await issueToken();
    const saved = await savedMember();
    await reset(token, password()).expect(400, { error });
    expect(await savedMember()).toEqual(saved);
    await reset(token).expect(200);
  });

  it('accepts a token only once even when reset requests overlap', async () => {
    const token = await issueToken();
    const passwords = [randomUUID(), randomUUID()];
    const responses = await Promise.all(passwords.map((password) => reset(token, password)));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    const accepted = responses.findIndex(({ status }) => status === 200);
    expect(responses[1 - accepted].body).toEqual(invalidToken);
    await request(app)
      .post('/api/auth/login')
      .send({ email: member.email, password: passwords[accepted] })
      .expect(200);
    expect((await savedMember()).sessionVersion).toBe(1);
  });
});
