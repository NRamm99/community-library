import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Notification } from '../src/models/notification.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const returnPath = (loanId) => `/api/loans/${loanId}/return`;
const tasksPath = '/api/notifications?view=volunteer-tasks';

describe('the reshelving task created by a return', () => {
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

  afterEach(() => vi.restoreAllMocks());

  function collection(name) {
    return getConnection().db.collection(name);
  }

  async function signIn(role = 'user', name = 'Test Member') {
    const user = await createUser({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
      name,
    });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return { agent, user };
  }

  async function borrow(agent) {
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    const book = await createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      shelfId: shelf._id,
      status: 'available',
    });
    const { body: loan } = await agent.post(`/api/books/${book._id}/loans`).expect(201);
    return { loan, book };
  }

  it('creates exactly one open volunteer task with the title and shelf, but not the returner', async () => {
    const { agent, user } = await signIn('user', 'Private Returner');
    const { loan, book } = await borrow(agent);
    await agent.post(returnPath(loan.id)).send({ placement: 'unknown' }).expect(200);
    const { agent: volunteer } = await signIn('volunteer');

    const { body, text } = await volunteer.get(tasksPath).expect(200);

    expect(body).toEqual([
      expect.objectContaining({
        audience: 'volunteer',
        type: 'needs_reshelving',
        referenceType: 'book',
        referenceId: book._id.toString(),
        handledAt: null,
        book: expect.objectContaining({
          title: 'Havet imellem os',
          shelf: { code: 'A02', genre: 'Romaner' },
        }),
      }),
    ]);
    expect(text).not.toContain(user._id.toString());
    expect(text).not.toContain('Private Returner');
    expect(text).not.toContain(user.email);
    expect(await collection('notifications').countDocuments()).toBe(1);
    expect(JSON.stringify(await collection('notifications').find().toArray())).not.toContain(
      user._id.toString(),
    );
  });

  it('creates no notification for an ordinary return', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);

    await agent.post(returnPath(loan.id)).expect(200);

    expect(await collection('notifications').countDocuments()).toBe(0);
  });

  it('creates no second notification when the same return is repeated', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    await agent.post(returnPath(loan.id)).send({ placement: 'unknown' }).expect(200);

    await agent.post(returnPath(loan.id)).send({ placement: 'unknown' }).expect(409);

    expect(await collection('notifications').countDocuments()).toBe(1);
  });

  it("creates no notification when another member tries to return someone else's loan", async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const { agent: other } = await signIn();

    await other.post(returnPath(loan.id)).send({ placement: 'unknown' }).expect(404);

    expect(await collection('notifications').countDocuments()).toBe(0);
  });

  it('creates no notification for an invalid placement', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);

    await agent.post(returnPath(loan.id)).send({ placement: 'known' }).expect(400);

    expect(await collection('notifications').countDocuments()).toBe(0);
  });

  it('rolls back the return when the notification cannot be saved', async () => {
    const { agent } = await signIn();
    const { loan, book } = await borrow(agent);
    let stagedBook;
    vi.spyOn(Notification.collection, 'insertOne').mockImplementationOnce(async (_doc, options) => {
      stagedBook = await collection('books').findOne({ _id: book._id }, options);
      throw new Error('Forced notification failure');
    });

    await agent
      .post(returnPath(loan.id))
      .send({ placement: 'unknown' })
      .expect(500, { error: 'Internal server error' });

    expect(stagedBook).toMatchObject({ status: 'needs_reshelving' });
    expect(await collection('books').findOne({ _id: book._id })).toMatchObject({
      status: 'on_loan',
    });
    expect(await collection('loans').findOne({ book: book._id })).toMatchObject({ active: true });
    expect(await collection('notifications').countDocuments()).toBe(0);
  });
});
