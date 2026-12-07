import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createUser, ensureGlobalAdmin } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const rolePath = (userId) => `/api/admin/users/${userId}/role`;

describe('protecting the global admin role', () => {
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

  async function signInAs(user) {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return agent;
  }

  async function addAdmin(name = 'Other Admin') {
    const email = `${randomUUID()}@example.test`;
    const user = await createUser({ email, passwordHash, role: 'admin', name });
    return { ...user, email };
  }

  async function addGlobalAdmin() {
    const email = `${randomUUID()}@example.test`;
    const user = await ensureGlobalAdmin({ name: 'Global Admin', email, passwordHash });
    return { ...user, email };
  }

  function storedUsers() {
    return getConnection().db.collection('users').find().sort({ _id: 1 }).toArray();
  }

  it.each(['user', 'volunteer', 'admin'])(
    'returns 409 when another admin sets the global admin to %s and changes nothing',
    async (role) => {
      const globalAdmin = await addGlobalAdmin();
      const agent = await signInAs(await addAdmin());
      const before = await storedUsers();

      const { body } = await agent.patch(rolePath(globalAdmin._id)).send({ role }).expect(409);

      expect(body).toEqual({ error: 'The global admin role cannot be changed' });
      expect(await storedUsers()).toEqual(before);
    },
  );

  it('returns 409 when the global admin changes their own role and keeps it', async () => {
    const globalAdmin = await addGlobalAdmin();
    const agent = await signInAs(globalAdmin);
    const before = await storedUsers();

    const { body } = await agent
      .patch(rolePath(globalAdmin._id))
      .send({ role: 'user' })
      .expect(409);

    expect(body).toEqual({ error: 'The global admin role cannot be changed' });
    expect(await storedUsers()).toEqual(before);
  });

  it('still lets the global admin change another admin', async () => {
    const globalAdmin = await addGlobalAdmin();
    const other = await addAdmin();
    const agent = await signInAs(globalAdmin);

    const { body } = await agent.patch(rolePath(other._id)).send({ role: 'user' }).expect(200);

    expect(body).toMatchObject({ id: other._id.toString(), role: 'user', isGlobalAdmin: false });
    const stored = await getConnection().db.collection('users').findOne({ _id: other._id });
    expect(stored.role).toBe('user');
  });

  it('marks only the global admin in the member list', async () => {
    const globalAdmin = await addGlobalAdmin();
    const other = await addAdmin();
    const agent = await signInAs(other);

    const { body } = await agent.get('/api/admin/users').expect(200);

    expect(body.find(({ id }) => id === globalAdmin._id.toString()).isGlobalAdmin).toBe(true);
    expect(body.find(({ id }) => id === other._id.toString()).isGlobalAdmin).toBe(false);
  });

  it('returns 400 for an invalid role before it reports the global admin conflict', async () => {
    const globalAdmin = await addGlobalAdmin();
    const agent = await signInAs(await addAdmin());

    await agent.patch(rolePath(globalAdmin._id)).send({ role: 'superuser' }).expect(400);
  });

  it.each(['user', 'volunteer'])(
    'returns 403 for a %s who targets the global admin',
    async (role) => {
      const globalAdmin = await addGlobalAdmin();
      const email = `${randomUUID()}@example.test`;
      const member = await createUser({ email, passwordHash, role, name: 'Member' });
      const agent = await signInAs({ ...member, email });
      const before = await storedUsers();

      await agent.patch(rolePath(globalAdmin._id)).send({ role: 'user' }).expect(403);

      expect(await storedUsers()).toEqual(before);
    },
  );

  it('returns 401 without a session and keeps the global admin role', async () => {
    const globalAdmin = await addGlobalAdmin();
    const before = await storedUsers();

    await request(app).patch(rolePath(globalAdmin._id)).send({ role: 'user' }).expect(401);

    expect(await storedUsers()).toEqual(before);
  });
});
