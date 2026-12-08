import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  create as createUser,
  ensureGlobalAdmin,
  savePasswordReset,
} from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const usersPath = '/api/admin/users';
const memberFields = ['email', 'id', 'incidentCount', 'isGlobalAdmin', 'name', 'role'];

describe('GET /api/admin/users', () => {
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

  async function signIn(role, name = 'Test Member') {
    const member = await addMember(name, role);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: member.email, password }).expect(200);
    return { agent, member };
  }

  function storedUsers() {
    return getConnection().db.collection('users').find().sort({ _id: 1 }).toArray();
  }

  it('lists three members with their name, email and role', async () => {
    const { agent, member: admin } = await signIn('admin', 'Zed Admin');
    const volunteer = await addMember('Alma Holm', 'volunteer');
    const user = await addMember('Maja Lund', 'user');

    const { body } = await agent.get(usersPath).expect(200);

    expect(body).toEqual([
      {
        id: volunteer._id.toString(),
        name: 'Alma Holm',
        email: volunteer.email,
        role: 'volunteer',
        isGlobalAdmin: false,
        incidentCount: 0,
      },
      {
        id: user._id.toString(),
        name: 'Maja Lund',
        email: user.email,
        role: 'user',
        isGlobalAdmin: false,
        incidentCount: 0,
      },
      {
        id: admin._id.toString(),
        name: 'Zed Admin',
        email: admin.email,
        role: 'admin',
        isGlobalAdmin: false,
        incidentCount: 0,
      },
    ]);
  });

  it('returns only the admin when there are no other members', async () => {
    const { agent, member } = await signIn('admin');

    const { body } = await agent.get(usersPath).expect(200);

    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(member._id.toString());
  });

  it('does not include any password hash or other private field', async () => {
    const { agent } = await signIn('admin');
    const other = await addMember('Maja Lund');
    await savePasswordReset(other.email, 'reset-token-hash', new Date(Date.now() + 60_000));
    const secrets = (await storedUsers()).flatMap(
      ({ passwordHash: hash, passwordResetTokenHash }) =>
        [hash, passwordResetTokenHash].filter(Boolean),
    );

    const { body, text } = await agent.get(usersPath).expect(200);

    expect(secrets.length).toBeGreaterThan(1);
    for (const secret of secrets) expect(text).not.toContain(secret);
    for (const member of body) expect(Object.keys(member).sort()).toEqual(memberFields);
  });

  it('lists the global admin with the admin role', async () => {
    const { agent } = await signIn('admin');
    const globalAdmin = await ensureGlobalAdmin({
      name: 'Global Admin',
      email: `${randomUUID()}@example.test`,
      passwordHash,
    });

    const { body } = await agent.get(usersPath).expect(200);

    expect(body.find(({ id }) => id === globalAdmin._id.toString())).toMatchObject({
      name: 'Global Admin',
      role: 'admin',
    });
  });

  it('sorts the members by name in Danish alphabetical order', async () => {
    const { agent } = await signIn('admin', 'Karen');
    for (const name of ['Åse', 'Østergaard', 'zoe', 'bo']) await addMember(name);

    const { body } = await agent.get(usersPath).expect(200);

    expect(body.map(({ name }) => name)).toEqual(['bo', 'Karen', 'zoe', 'Østergaard', 'Åse']);
  });

  it('does not change any member', async () => {
    const { agent } = await signIn('admin');
    await addMember('Alma Holm', 'volunteer');
    const before = await storedUsers();

    await agent.get(usersPath).expect(200);

    expect(await storedUsers()).toEqual(before);
  });

  it('returns 401 without a session', async () => {
    await addMember('Maja Lund');

    await request(app).get(usersPath).expect(401, { error: 'Authentication required' });
  });

  it.each(['user', 'volunteer'])('returns 403 without any member data for a %s', async (role) => {
    const { agent } = await signIn(role);
    await addMember('Maja Lund');

    await agent.get(usersPath).expect(403, { error: 'Insufficient permissions' });
  });
});
