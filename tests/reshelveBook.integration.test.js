import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Notification } from '../src/models/notification.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const reshelvePath = (bookId) => `/api/books/${bookId}/reshelve`;
const tasksPath = (status) => `/api/notifications?status=${status}&view=volunteer-tasks`;

describe('PATCH /api/books/:bookId/reshelve', () => {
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

  const collection = (name) => getConnection().db.collection(name);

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

  async function addBook(status = 'available') {
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      shelfId: shelf._id,
      status,
    });
  }

  // A member returns the book without knowing where it belongs, as in the real flow.
  async function returnedWithUnknownShelf() {
    const { agent: member, user } = await signIn('user', 'Private Returner');
    const book = await addBook();
    const { body: loan } = await member.post(`/api/books/${book._id}/loans`).expect(201);
    await member.post(`/api/loans/${loan.id}/return`).send({ placement: 'unknown' }).expect(200);
    return { book, member, returner: user };
  }

  async function storedState() {
    const [books, notifications] = await Promise.all(
      ['books', 'notifications'].map((name) => collection(name).find().sort({ _id: 1 }).toArray()),
    );
    return { books, notifications };
  }

  it('makes the book available and finishes the reshelving task', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');

    const { body } = await agent.patch(reshelvePath(book._id)).expect(200);

    expect(body).toEqual({ id: book._id.toString(), status: 'available' });
    const stored = await storedState();
    expect(stored.books[0]).toMatchObject({ status: 'available', shelfId: book.shelfId });
    expect(stored.notifications).toHaveLength(1);
    expect(stored.notifications[0].handledAt).toBeInstanceOf(Date);
  });

  it('shows the book as available with its shelf in the catalog and on the book page', async () => {
    const { book, member } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');

    await agent.patch(reshelvePath(book._id)).expect(200);

    const { body } = await member.get(`/api/books/${book._id}`).expect(200);
    expect(body).toMatchObject({ status: 'available', shelf: { code: 'A02', genre: 'Romaner' } });
    const catalog = await member.get('/api/books').expect(200);
    expect(catalog.body.find(({ id }) => id === book._id.toString()).status).toBe('available');
  });

  it('moves the task from open to finished in the volunteer view', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');
    expect((await agent.get(tasksPath('open')).expect(200)).body).toHaveLength(1);

    await agent.patch(reshelvePath(book._id)).expect(200);

    expect((await agent.get(tasksPath('open')).expect(200)).body).toEqual([]);
    expect((await agent.get(tasksPath('handled')).expect(200)).body).toHaveLength(1);
  });

  it('lets the next member borrow the reshelved book', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent: volunteer } = await signIn('volunteer');
    const { agent: other } = await signIn();
    await other.post(`/api/books/${book._id}/loans`).expect(409);

    await volunteer.patch(reshelvePath(book._id)).expect(200);

    await other.post(`/api/books/${book._id}/loans`).expect(201);
  });

  it('lets an admin register the book as reshelved', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('admin');

    await agent.patch(reshelvePath(book._id)).expect(200);
  });

  it('does not reveal who returned the book', async () => {
    const { book, returner } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');

    const { text } = await agent.patch(reshelvePath(book._id)).expect(200);

    expect(text).not.toContain(returner._id.toString());
    expect(text).not.toContain('Private Returner');
  });

  it.each(['available', 'on_loan', 'reported_missing', 'lost'])(
    'returns 409 for a %s book and changes nothing',
    async (status) => {
      const book = await addBook(status);
      const { agent } = await signIn('volunteer');
      const before = await storedState();

      const { body } = await agent.patch(reshelvePath(book._id)).expect(409);

      expect(body).toEqual({ error: expect.any(String) });
      expect(await storedState()).toEqual(before);
    },
  );

  it('returns 409 for a second request and keeps the one finished task', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');
    await agent.patch(reshelvePath(book._id)).expect(200);
    const before = await storedState();

    await agent.patch(reshelvePath(book._id)).expect(409);

    expect(await storedState()).toEqual(before);
  });

  it('returns 404 for an unknown book', async () => {
    const { agent } = await signIn('volunteer');

    await agent.patch(reshelvePath(new Types.ObjectId())).expect(404);
  });

  it.each(['not-an-id', '123'])('returns 400 for the malformed book id %s', async (bookId) => {
    const { agent } = await signIn('volunteer');

    await agent.patch(reshelvePath(bookId)).expect(400);
  });

  it('returns 403 for a user and changes nothing', async () => {
    const { book, member } = await returnedWithUnknownShelf();
    const before = await storedState();

    await member.patch(reshelvePath(book._id)).expect(403);

    expect(await storedState()).toEqual(before);
  });

  it('returns 401 without login and changes nothing', async () => {
    const { book } = await returnedWithUnknownShelf();
    const before = await storedState();

    await request(app).patch(reshelvePath(book._id)).expect(401);

    expect(await storedState()).toEqual(before);
  });

  it('accepts only one of two concurrent requests', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');

    const results = await Promise.all([
      agent.patch(reshelvePath(book._id)),
      agent.patch(reshelvePath(book._id)),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await storedState()).books[0].status).toBe('available');
  });

  it('rolls back the status when the task cannot be finished', async () => {
    const { book } = await returnedWithUnknownShelf();
    const { agent } = await signIn('volunteer');
    const before = await storedState();
    vi.spyOn(Notification.collection, 'updateMany').mockRejectedValueOnce(
      new Error('Forced task failure'),
    );

    await agent.patch(reshelvePath(book._id)).expect(500, { error: 'Internal server error' });

    expect(await storedState()).toEqual(before);
  });
});
