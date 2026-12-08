import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const resolvePath = (reportId) => `/api/reports/${reportId}/resolve`;

describe('PATCH /api/reports/:reportId/resolve', () => {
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

  async function signIn(role = 'user') {
    const email = `${randomUUID()}@example.test`;
    const user = await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return { agent, user };
  }

  function addBook(status = 'available') {
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status,
    });
  }

  // The member reports the book through the real endpoint, so the task is created as in use.
  async function reportMissing() {
    const { agent: member, user } = await signIn();
    const book = await addBook();
    const { body } = await member
      .post(`/api/books/${book._id}/reports`)
      .send({ type: 'not_on_shelf' })
      .expect(201);
    return { book, reportId: body.id, member, reporter: user };
  }

  async function storedState() {
    const names = ['books', 'reports', 'notifications'];
    const [booksState, reportsState, notificationsState] = await Promise.all(
      names.map((name) => collection(name).find().sort({ _id: 1 }).toArray()),
    );
    return { books: booksState, reports: reportsState, notifications: notificationsState };
  }

  it('makes a found book available, closes the report and finishes the task', async () => {
    const { book, reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');

    const { body } = await agent
      .patch(resolvePath(reportId))
      .send({ resolution: 'found' })
      .expect(200);

    const stored = await storedState();
    expect(stored.books[0]).toMatchObject({ _id: book._id, status: 'available' });
    expect(stored.reports[0]).toMatchObject({
      resolution: 'found',
      closedAt: expect.any(Date),
    });
    expect(stored.notifications[0].handledAt).toBeInstanceOf(Date);
    expect(body).toEqual({
      id: reportId,
      bookId: book._id.toString(),
      type: 'not_on_shelf',
      resolution: 'found',
      closedAt: stored.reports[0].closedAt.toISOString(),
    });
  });

  it('shows a found book as available in the catalog straight away', async () => {
    const { book, reportId, member } = await reportMissing();
    const { agent } = await signIn('volunteer');

    await agent.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(200);

    const { body } = await member.get(`/api/books/${book._id}`).expect(200);
    expect(body.status).toBe('available');
  });

  it('marks a lost book lost, closes the report and finishes the task', async () => {
    const { book, reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');

    const { body } = await agent
      .patch(resolvePath(reportId))
      .send({ resolution: 'lost' })
      .expect(200);

    const stored = await storedState();
    expect(stored.books[0]).toMatchObject({ _id: book._id, status: 'lost' });
    expect(stored.reports[0]).toMatchObject({ resolution: 'lost', closedAt: expect.any(Date) });
    expect(stored.notifications[0].handledAt).toBeInstanceOf(Date);
    expect(body.resolution).toBe('lost');
  });

  it('hides a lost book from members and keeps it visible to an admin', async () => {
    const { book, reportId, member } = await reportMissing();
    const { agent: volunteer } = await signIn('volunteer');
    const { agent: admin } = await signIn('admin');

    await volunteer.patch(resolvePath(reportId)).send({ resolution: 'lost' }).expect(200);

    await member.get(`/api/books/${book._id}`).expect(404);
    const catalog = await member.get('/api/books').expect(200);
    expect(catalog.body.map(({ id }) => id)).not.toContain(book._id.toString());
    expect((await admin.get(`/api/books/${book._id}`).expect(200)).body.status).toBe('lost');
  });

  it('moves the task from open to finished in the volunteer view', async () => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');
    const tasks = (status) =>
      agent.get(`/api/notifications?status=${status}&view=volunteer-tasks`).expect(200);

    expect((await tasks('open')).body).toHaveLength(1);
    await agent.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(200);

    expect((await tasks('open')).body).toEqual([]);
    expect((await tasks('handled')).body).toHaveLength(1);
  });

  it('lets an admin resolve a report', async () => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('admin');

    await agent.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(200);
  });

  it('does not reveal who reported the book', async () => {
    const { reportId, reporter } = await reportMissing();
    const { agent } = await signIn('volunteer');

    const { text } = await agent
      .patch(resolvePath(reportId))
      .send({ resolution: 'found' })
      .expect(200);

    expect(text).not.toContain(reporter._id.toString());
  });

  it('returns 409 when the report is already closed and changes nothing', async () => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');
    await agent.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(200);
    const before = await storedState();

    const { body } = await agent
      .patch(resolvePath(reportId))
      .send({ resolution: 'lost' })
      .expect(409);

    expect(body).toEqual({ error: expect.any(String) });
    expect(await storedState()).toEqual(before);
  });

  it('returns 409 for a report of another type and changes nothing', async () => {
    const book = await addBook('available');
    const { user } = await signIn();
    const { insertedId } = await collection('reports').insertOne({
      type: 'worn_out',
      bookId: book._id,
      userId: user._id,
      loanId: null,
      note: null,
      createdAt: new Date(),
      closedAt: null,
      resolution: null,
    });
    const { agent } = await signIn('volunteer');
    const before = await storedState();

    await agent.patch(resolvePath(insertedId)).send({ resolution: 'lost' }).expect(409);

    expect(await storedState()).toEqual(before);
  });

  it('returns 409 and keeps the report open when the book is no longer reported missing', async () => {
    const { book, reportId } = await reportMissing();
    await collection('books').updateOne({ _id: book._id }, { $set: { status: 'available' } });
    const { agent } = await signIn('volunteer');
    const before = await storedState();

    await agent.patch(resolvePath(reportId)).send({ resolution: 'lost' }).expect(409);

    expect(await storedState()).toEqual(before);
  });

  it('returns 404 for an unknown report', async () => {
    const { agent } = await signIn('volunteer');

    await agent.patch(resolvePath(new Types.ObjectId())).send({ resolution: 'found' }).expect(404);
  });

  it.each([
    ['an unknown resolution', { resolution: 'maybe' }],
    ['a missing resolution', {}],
    ['an object resolution', { resolution: { $ne: null } }],
  ])('returns 400 for %s and changes nothing', async (_label, body) => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');
    const before = await storedState();

    await agent.patch(resolvePath(reportId)).send(body).expect(400);

    expect(await storedState()).toEqual(before);
  });

  it.each(['not-an-id', '123'])('returns 400 for the malformed report id %s', async (reportId) => {
    const { agent } = await signIn('volunteer');

    await agent.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(400);
  });

  it('returns 403 for a user and changes nothing', async () => {
    const { reportId, member } = await reportMissing();
    const before = await storedState();

    await member.patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(403);

    expect(await storedState()).toEqual(before);
  });

  it('returns 401 without login and changes nothing', async () => {
    const { reportId } = await reportMissing();
    const before = await storedState();

    await request(app).patch(resolvePath(reportId)).send({ resolution: 'found' }).expect(401);

    expect(await storedState()).toEqual(before);
  });

  it('accepts only one of two concurrent resolutions', async () => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');

    const results = await Promise.all([
      agent.patch(resolvePath(reportId)).send({ resolution: 'found' }),
      agent.patch(resolvePath(reportId)).send({ resolution: 'lost' }),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const stored = await storedState();
    const [winner] = results.filter(({ status }) => status === 200);
    expect(stored.reports[0].resolution).toBe(winner.body.resolution);
    expect(stored.books[0].status).toBe(winner.body.resolution === 'found' ? 'available' : 'lost');
  });

  it('rolls back the report and the task when the book update fails', async () => {
    const { reportId } = await reportMissing();
    const { agent } = await signIn('volunteer');
    const before = await storedState();
    vi.spyOn(Book.collection, 'updateOne').mockRejectedValueOnce(new Error('Forced failure'));

    await agent
      .patch(resolvePath(reportId))
      .send({ resolution: 'found' })
      .expect(500, { error: 'Internal server error' });

    expect(await storedState()).toEqual(before);
  });
});
