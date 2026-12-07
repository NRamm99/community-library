import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan, prepareLoans } from '../src/repositories/loanRepository.js';
import {
  create as createUser,
  ensureGlobalAdmin,
  savePasswordReset,
} from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const userPath = (userId) => `/api/admin/users/${userId}`;
const detailFields = ['activeLoans', 'email', 'id', 'isGlobalAdmin', 'name', 'role'];
const loanFields = ['author', 'bookId', 'id', 'loanedAt', 'title'];

describe('GET /api/admin/users/:userId', () => {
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

  function addBook(title, author = 'Alma Beck', status = 'on_loan') {
    return createBook({
      title,
      author,
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status,
    });
  }

  async function lend(book, borrower, loanedAt) {
    await prepareLoans();
    return createLoan({ book: book._id, borrower: borrower._id, loanedAt });
  }

  function loans() {
    return getConnection().db.collection('loans');
  }

  function storedState() {
    const { db } = getConnection();
    return Promise.all([
      db.collection('users').find().sort({ _id: 1 }).toArray(),
      loans().find().sort({ _id: 1 }).toArray(),
    ]);
  }

  it('returns the name, e-mail, role and active loans of a member', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund', 'volunteer');
    const newer = await addBook('Havet imellem os', 'Alma Beck');
    const older = await addBook('Stille vand', 'Bo Holm');
    const newerLoan = await lend(newer, member, new Date('2026-11-20T10:00:00Z'));
    const olderLoan = await lend(older, member, new Date('2026-08-01T10:00:00Z'));

    const { body } = await agent.get(userPath(member._id)).expect(200);

    expect(body).toEqual({
      id: member._id.toString(),
      name: 'Maja Lund',
      email: member.email,
      role: 'volunteer',
      isGlobalAdmin: false,
      activeLoans: [
        {
          id: olderLoan._id.toString(),
          bookId: older._id.toString(),
          title: 'Stille vand',
          author: 'Bo Holm',
          loanedAt: '2026-08-01T10:00:00.000Z',
        },
        {
          id: newerLoan._id.toString(),
          bookId: newer._id.toString(),
          title: 'Havet imellem os',
          author: 'Alma Beck',
          loanedAt: '2026-11-20T10:00:00.000Z',
        },
      ],
    });
  });

  it('leaves out returned loans and the loans of other members', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');
    const other = await addMember('Elias Brandt');
    const borrowed = await addBook('Havet imellem os');
    const returned = await addBook('Stille vand', 'Bo Holm', 'available');
    const othersBook = await addBook('Mørkets hjerte');
    await lend(borrowed, member);
    await lend(othersBook, other);
    await loans().insertOne({
      book: returned._id,
      borrower: member._id,
      loanedAt: new Date('2026-01-01T10:00:00Z'),
      returnedAt: new Date('2026-01-10T10:00:00Z'),
      active: false,
    });

    const { body } = await agent.get(userPath(member._id)).expect(200);

    expect(body.activeLoans.map(({ title }) => title)).toEqual(['Havet imellem os']);
  });

  it('returns an empty list of active loans for a member without loans', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');

    const { body } = await agent.get(userPath(member._id)).expect(200);

    expect(body.activeLoans).toEqual([]);
  });

  it('does not include any password hash or other private field', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');
    await lend(await addBook('Havet imellem os'), member);
    await savePasswordReset(member.email, 'reset-token-hash', new Date(Date.now() + 60_000));
    const [users] = await storedState();
    const stored = users.find(({ _id }) => _id.equals(member._id));

    const { body, text } = await agent.get(userPath(member._id)).expect(200);

    expect(text).not.toContain(stored.passwordHash);
    expect(text).not.toContain(stored.passwordResetTokenHash);
    expect(Object.keys(body).sort()).toEqual(detailFields);
    expect(Object.keys(body.activeLoans[0]).sort()).toEqual(loanFields);
  });

  it('shows the global admin with the admin role', async () => {
    const { agent } = await signIn('admin');
    const globalAdmin = await ensureGlobalAdmin({
      name: 'Global Admin',
      email: `${randomUUID()}@example.test`,
      passwordHash,
    });

    const { body } = await agent.get(userPath(globalAdmin._id)).expect(200);

    expect(body).toMatchObject({ name: 'Global Admin', role: 'admin' });
  });

  it('prevents caching of the member details', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');

    const response = await agent.get(userPath(member._id)).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('does not change any member or loan', async () => {
    const { agent } = await signIn('admin');
    const member = await addMember('Maja Lund');
    await lend(await addBook('Havet imellem os'), member);
    const before = await storedState();

    await agent.get(userPath(member._id)).expect(200);

    expect(await storedState()).toEqual(before);
  });

  it('returns 404 for a member that does not exist', async () => {
    const { agent } = await signIn('admin');

    await agent.get(userPath(new Types.ObjectId())).expect(404, { error: 'Member not found' });
  });

  it('returns 400 for an id that is not a valid ObjectId', async () => {
    const { agent } = await signIn('admin');

    await agent.get(userPath('not-an-id')).expect(400, { error: 'Invalid user id' });
  });

  it('returns 401 without a session', async () => {
    const member = await addMember('Maja Lund');

    await request(app).get(userPath(member._id)).expect(401, { error: 'Authentication required' });
  });

  it.each(['user', 'volunteer'])('returns 403 without any member data for a %s', async (role) => {
    const { agent } = await signIn(role);
    const member = await addMember('Maja Lund');

    await agent.get(userPath(member._id)).expect(403, { error: 'Insufficient permissions' });
  });
});
