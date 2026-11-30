import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { create } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const loginPath = '/api/auth/login';
const logoutPath = '/api/auth/logout';
const mePath = '/api/auth/me';

describe('auth API', () => {
  const getConnection = useTestDatabase();
  const password = randomUUID();
  let passwordHash;
  let authApp;

  beforeAll(async () => {
    authApp = createApp({
      connection: getConnection(),
      sessionSecret: randomBytes(32).toString('hex'),
    });
    passwordHash = await hashPassword(password);
  });

  async function createMember() {
    return create({ name: 'Test Member', email: `${randomUUID()}@example.test`, passwordHash });
  }

  it('logs in with an HttpOnly cookie and returns the same public profile from me', async () => {
    const member = await createMember();
    const profile = { id: member._id.toString(), name: member.name, role: 'user' };
    const agent = request.agent(authApp);

    const login = await agent.post(loginPath).send({ email: member.email, password });
    expect(login.status).toBe(200);
    expect(login.body).toEqual(profile);
    expect(login.headers['set-cookie'][0]).toMatch(/; HttpOnly/);
    expect(login.headers['set-cookie'][0]).toMatch(/; SameSite=Lax/);

    const me = await agent.get(mePath);
    expect(me.status).toBe(200);
    expect(me.body).toEqual(profile);

    const [session] = await getConnection().db.collection('sessions').find().toArray();
    const { cookie, ...userData } = JSON.parse(session.session);
    expect(cookie.httpOnly).toBe(true);
    expect(userData).toEqual({ userId: profile.id });
  });

  it('returns the same 401 for an unknown email and an incorrect password', async () => {
    const member = await createMember();
    const wrongPassword = await request(authApp)
      .post(loginPath)
      .send({ email: member.email, password: randomUUID() });
    const unknownEmail = await request(authApp)
      .post(loginPath)
      .send({ email: `${randomUUID()}@example.test`, password });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual({ error: 'Invalid email or password' });
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    expect(unknownEmail.headers['set-cookie']).toBeUndefined();
    expect(await getConnection().db.collection('sessions').countDocuments()).toBe(0);
  });

  it.each([
    ['missing fields', () => ({})],
    ['missing password', (email) => ({ email })],
    ['missing email', (_email, password) => ({ password })],
    ['non-string email', (_email, password) => ({ email: {}, password })],
    ['non-string password', (email) => ({ email, password: [] })],
    ['malformed email', (_email, password) => ({ email: 'invalid', password })],
  ])('returns 400 for %s', async (_label, payload) => {
    const response = await request(authApp)
      .post(loginPath)
      .send(payload('member@example.test', password));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await getConnection().db.collection('sessions').countDocuments()).toBe(0);
  });

  it('returns 401 from me without login', async () => {
    const response = await request(authApp).get(mePath);
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'Authentication required' });
  });

  it('uses the new database role on the next request with the same cookie', async () => {
    const member = await createMember();
    const agent = request.agent(authApp);
    await agent.post(loginPath).send({ email: member.email, password }).expect(200);

    await getConnection()
      .db.collection('users')
      .updateOne({ _id: member._id }, { $set: { role: 'volunteer' } });

    const response = await agent.get(mePath).expect(200);
    expect(response.body).toEqual({
      id: member._id.toString(),
      name: member.name,
      role: 'volunteer',
    });
  });

  it('returns 401 when the session user has been deleted', async () => {
    const member = await createMember();
    const agent = request.agent(authApp);
    await agent.post(loginPath).send({ email: member.email, password }).expect(200);
    await getConnection().db.collection('users').deleteOne({ _id: member._id });
    await agent.get(mePath).expect(401, { error: 'Authentication required' });
  });

  it('deletes the session at logout and rejects the old cookie', async () => {
    const member = await createMember();
    const agent = request.agent(authApp);
    const login = await agent.post(loginPath).send({ email: member.email, password }).expect(200);
    const originalCookie = login.headers['set-cookie'][0].split(';')[0];

    const logout = await agent.post(logoutPath).expect(204);
    expect(logout.text).toBe('');
    expect(logout.headers['set-cookie'][0]).toContain('library.sid=;');
    expect(await getConnection().db.collection('sessions').countDocuments()).toBe(0);
    await agent.get(mePath).expect(401);
    await request(authApp).get(mePath).set('Cookie', originalCookie).expect(401);
  });

  it('returns 401 when logging out without a session', async () => {
    await request(authApp).post(logoutPath).expect(401, { error: 'Authentication required' });
  });

  it('replaces the session ID on a new successful login', async () => {
    const member = await createMember();
    const agent = request.agent(authApp);
    const credentials = { email: member.email, password };
    const first = await agent.post(loginPath).send(credentials).expect(200);
    const firstCookie = first.headers['set-cookie'][0].split(';')[0];
    const second = await agent.post(loginPath).send(credentials).expect(200);
    const secondCookie = second.headers['set-cookie'][0].split(';')[0];

    expect(secondCookie).not.toBe(firstCookie);
    await request(authApp).get(mePath).set('Cookie', firstCookie).expect(401);
    await agent.get(mePath).expect(200);
    expect(await getConnection().db.collection('sessions').countDocuments()).toBe(1);
  });
});
