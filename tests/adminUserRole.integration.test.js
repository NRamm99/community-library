import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const rolePath = (userId) => `/api/admin/users/${userId}/role`;

describe('PATCH /api/admin/users/:userId/role', () => {
  const getConnection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({
      connection: getConnection(),
      sessionSecret: randomBytes(32).toString('hex'),
    });
    passwordHash = await hashPassword(password);
  });

  async function addMember(name, role = 'user') {
    const email = `${randomUUID()}@example.test`;
    const member = await createUser({ email, passwordHash, role, name });
    return { ...member, email };
  }

  async function signIn(role, name = 'Test Admin') {
    const member = await addMember(name, role);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: member.email, password }).expect(200);
    return { agent, member };
  }

  function storedUser(id) {
    return getConnection().db.collection('users').findOne({ _id: id });
  }

  async function storedRole(id) {
    return (await storedUser(id)).role;
  }

  it('changes a user to a volunteer and returns the member', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');

    const { body } = await agent
      .patch(rolePath(member._id))
      .send({ role: 'volunteer' })
      .expect(200);

    expect(body).toEqual({
      id: member._id.toString(),
      name: 'Maja Lund',
      email: member.email,
      role: 'volunteer',
      isGlobalAdmin: false,
    });
    expect(await storedRole(member._id)).toBe('volunteer');
  });

  it('gives a promoted member admin access on the next request without a new login', async () => {
    const { agent: admin } = await signIn('admin');
    const { agent: memberAgent, member } = await signIn('user', 'Maja Lund');
    await memberAgent.get('/api/admin').expect(403);

    await admin.patch(rolePath(member._id)).send({ role: 'admin' }).expect(200);

    await memberAgent.get('/api/admin').expect(200, { status: 'ok' });
  });

  it('removes admin access from a demoted admin on the next request without a new login', async () => {
    const { agent: admin } = await signIn('admin');
    const { agent: otherAdmin, member } = await signIn('admin', 'Liv Sørensen');
    await otherAdmin.get('/api/admin').expect(200);

    await admin.patch(rolePath(member._id)).send({ role: 'user' }).expect(200);

    await otherAdmin.get('/api/admin').expect(403, { error: 'Insufficient permissions' });
    await otherAdmin.get('/api/auth/me').expect(200);
  });

  it('returns 200 and keeps the role when it is the same as before', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Alma Holm', 'volunteer');

    const { body } = await agent
      .patch(rolePath(member._id))
      .send({ role: 'volunteer' })
      .expect(200);

    expect(body.role).toBe('volunteer');
    expect(await storedRole(member._id)).toBe('volunteer');
  });

  it('never returns the password hash and keeps the session version', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');
    const before = await storedUser(member._id);

    const { body, text } = await agent
      .patch(rolePath(member._id))
      .send({ role: 'volunteer' })
      .expect(200);

    expect(text).not.toContain(before.passwordHash);
    expect(Object.keys(body).sort()).toEqual(['email', 'id', 'isGlobalAdmin', 'name', 'role']);
    expect((await storedUser(member._id)).sessionVersion).toBe(before.sessionVersion);
  });

  it.each([
    ['an unknown role', { role: 'superuser' }],
    ['a missing role', {}],
    ['a role that is a number', { role: 2 }],
    ['a role that is a query object', { role: { $ne: null } }],
  ])('returns 400 for %s and keeps the role', async (_case, payload) => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');

    await agent.patch(rolePath(member._id)).send(payload).expect(400, { error: 'Invalid role' });

    expect(await storedRole(member._id)).toBe('user');
  });

  it('returns 400 for an id that is not a valid ObjectId', async () => {
    const { agent } = await signIn('admin');

    await agent
      .patch(rolePath('not-an-id'))
      .send({ role: 'volunteer' })
      .expect(400, { error: 'Invalid user id' });
  });

  it('returns 404 for a member that does not exist', async () => {
    const { agent } = await signIn('admin');

    await agent
      .patch(rolePath(new Types.ObjectId()))
      .send({ role: 'volunteer' })
      .expect(404, { error: 'Member not found' });
  });

  it('returns 409 when an admin tries to change their own role and keeps it', async () => {
    const { agent, member } = await signIn('admin');

    await agent
      .patch(rolePath(member._id))
      .send({ role: 'user' })
      .expect(409, { error: 'You cannot change your own role' });

    expect(await storedRole(member._id)).toBe('admin');
  });

  it('returns 401 without a session and keeps the role', async () => {
    const member = await addMember('Maja Lund');

    await request(app)
      .patch(rolePath(member._id))
      .send({ role: 'admin' })
      .expect(401, { error: 'Authentication required' });

    expect(await storedRole(member._id)).toBe('user');
  });

  it.each(['user', 'volunteer'])('returns 403 for a %s and keeps the role', async (role) => {
    const { agent } = await signIn(role);
    const member = await addMember('Maja Lund');

    await agent
      .patch(rolePath(member._id))
      .send({ role: 'admin' })
      .expect(403, { error: 'Insufficient permissions' });

    expect(await storedRole(member._id)).toBe('user');
  });
});
