import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Notification } from '../src/models/notification.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const path = (id) => `/api/books/${id}/reports`;
const payload = { type: 'not_on_shelf' };

describe('POST /api/books/:bookId/reports', () => {
  const connection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({ connection: connection(), sessionSecret: randomBytes(32).toString('hex') });
    passwordHash = await hashPassword(password);
  });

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

  const collection = (name) => connection().db.collection(name);

  async function expectStored(book, status, count) {
    expect(await collection('books').findOne({ _id: book._id })).toMatchObject({ status });
    expect(await collection('reports').countDocuments()).toBe(count);
    expect(await collection('notifications').countDocuments()).toBe(count);
  }

  it('creates a report, updates both book views and queues a volunteer task', async () => {
    const { agent, user } = await signIn();
    const book = await addBook();
    const { body } = await agent.post(path(book._id)).send(payload).expect(201);
    const [report] = await collection('reports').find().toArray();
    expect(report).toMatchObject({
      ...payload,
      bookId: book._id,
      userId: user._id,
      loanId: null,
      closedAt: null,
    });
    expect(body).toEqual({
      id: report._id.toString(),
      bookId: book._id.toString(),
      ...payload,
      createdAt: report.createdAt.toISOString(),
    });
    await expectStored(book, 'reported_missing', 1);
    const { agent: volunteer } = await signIn('volunteer');
    const tasks = await volunteer.get('/api/notifications').expect(200);
    expect(tasks.body).toEqual([
      expect.objectContaining({
        ...payload,
        audience: 'volunteer',
        referenceType: 'report',
        referenceId: body.id,
        book: { title: book.title, shelf: null },
      }),
    ]);
    for (const role of ['user', 'volunteer', 'admin']) {
      const { agent: reader } = await signIn(role);
      const detail = await reader.get(`/api/books/${book._id}`).expect(200);
      const catalog = await reader.get('/api/books').expect(200);
      expect(detail.body.status).toBe('reported_missing');
      expect(catalog.body).toEqual([
        expect.objectContaining({ id: body.bookId, status: 'reported_missing' }),
      ]);
    }
    await agent.post(`/api/books/${book._id}/loans`).expect(409);
  });

  it('allows only one concurrent report and rejects a repeat', async () => {
    const { agent } = await signIn();
    const { agent: other } = await signIn('volunteer');
    const book = await addBook();
    const results = await Promise.all([
      agent.post(path(book._id)).send(payload),
      other.post(path(book._id)).send(payload),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    await agent.post(path(book._id)).send(payload).expect(409);
    await expectStored(book, 'reported_missing', 1);
  });

  it.each(['on_loan', 'needs_reshelving', 'reported_missing', 'lost'])(
    'returns 409 without writing when a visible book is %s',
    async (status) => {
      const { agent } = await signIn('admin');
      const book = await addBook(status);
      await agent.post(path(book._id)).send(payload).expect(409);
      await expectStored(book, status, 0);
    },
  );

  it('rejects an open report even if the book is available', async () => {
    const { agent, user } = await signIn();
    const book = await addBook();
    await collection('reports').insertOne({
      ...payload,
      bookId: book._id,
      userId: user._id,
      closedAt: null,
    });
    await agent.post(path(book._id)).send(payload).expect(409);
    expect(await collection('reports').countDocuments()).toBe(1);
    expect(await collection('notifications').countDocuments()).toBe(0);
    expect(await collection('books').findOne({ _id: book._id })).toMatchObject({
      status: 'available',
    });
  });

  it('returns the same 404 for a lost book and an unknown book to members', async () => {
    const { agent } = await signIn();
    const book = await addBook('lost');
    for (const id of [book._id, new Types.ObjectId()]) {
      await agent.post(path(id)).send(payload).expect(404, { error: 'Book not found' });
    }
    await expectStored(book, 'lost', 0);
  });

  it('validates the id and report type and requires a session', async () => {
    const { agent } = await signIn();
    const book = await addBook();
    await agent.post(path('invalid')).send(payload).expect(400);
    await agent.post(path(book._id)).send({}).expect(400);
    await agent.post(path(book._id)).send({ type: 'worn_out' }).expect(400);
    await request(app).post(path(book._id)).send(payload).expect(401);
    await expectStored(book, 'available', 0);
  });

  it('rolls back the book and report when the notification insert fails', async () => {
    const { agent } = await signIn();
    const book = await addBook();
    let stagedBook;
    let stagedReport;
    const insert = vi
      .spyOn(Notification.collection, 'insertOne')
      .mockImplementationOnce(async ({ referenceId }, { session }) => {
        stagedBook = await collection('books').findOne({ _id: book._id }, { session });
        stagedReport = await collection('reports').findOne({ _id: referenceId }, { session });
        throw new Error('Simulated notification insert failure');
      });
    try {
      await agent
        .post(path(book._id))
        .send(payload)
        .expect(500, { error: 'Internal server error' });
      expect(stagedBook).toMatchObject({ status: 'reported_missing' });
      expect(stagedReport).toMatchObject({ ...payload, bookId: book._id });
      await expectStored(book, 'available', 0);
    } finally {
      insert.mockRestore();
    }
  });
});
