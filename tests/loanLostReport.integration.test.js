import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const reportPath = (loanId) => `/api/loans/${loanId}/reports`;
const payload = { type: 'lost_by_borrower', note: 'Mistet i toget.' };

describe('reporting a borrowed book lost', () => {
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

  async function signIn(role = 'user') {
    const user = await createUser({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
      name: 'Test Member',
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

  async function storedState() {
    const [books, loans, reports, notifications] = await Promise.all(
      ['books', 'loans', 'reports', 'notifications'].map((name) =>
        collection(name).find().sort({ _id: 1 }).toArray(),
      ),
    );
    return { books, loans, reports, notifications };
  }

  it('saves the report, closes the loan and marks the book lost', async () => {
    const { agent, user } = await signIn();
    const { loan, book } = await borrow(agent);

    const { body } = await agent.post(reportPath(loan.id)).send(payload).expect(201);

    const stored = await storedState();
    expect(stored.reports).toEqual([
      expect.objectContaining({
        type: 'lost_by_borrower',
        note: 'Mistet i toget.',
        bookId: book._id,
        userId: user._id,
        loanId: new Types.ObjectId(loan.id),
        closedAt: null,
      }),
    ]);
    expect(body).toEqual({
      id: stored.reports[0]._id.toString(),
      loanId: loan.id,
      bookId: book._id.toString(),
      type: 'lost_by_borrower',
      createdAt: stored.reports[0].createdAt.toISOString(),
    });
    expect(stored.loans).toEqual([
      expect.objectContaining({ active: false, returnedAt: expect.any(Date) }),
    ]);
    expect(stored.books[0]).toMatchObject({ status: 'lost', shelfId: book.shelfId });
  });

  it('removes the book from Mine lån, the catalog and the admin loan list, and blocks borrowing', async () => {
    const { agent } = await signIn();
    const { loan, book } = await borrow(agent);
    const { agent: admin } = await signIn('admin');
    const { agent: other } = await signIn();

    await agent.post(reportPath(loan.id)).send(payload).expect(201);

    await agent.get('/api/me/loans').expect(200, []);
    const catalog = await other.get('/api/books').expect(200);
    expect(catalog.body.map(({ id }) => id)).not.toContain(book._id.toString());
    await other.get(`/api/books/${book._id}`).expect(404);
    expect((await admin.get('/api/admin/loans').expect(200)).body).toEqual([]);
    await other.post(`/api/books/${book._id}/loans`).expect(404);
  });

  it('keeps the lost book visible to an admin', async () => {
    const { agent } = await signIn();
    const { loan, book } = await borrow(agent);
    const { agent: admin } = await signIn('admin');

    await agent.post(reportPath(loan.id)).send(payload).expect(201);

    const { body } = await admin.get(`/api/books/${book._id}`).expect(200);
    expect(body.status).toBe('lost');
  });

  it('does not reveal the borrower in the answer and creates no notification', async () => {
    const { agent, user } = await signIn();
    const { loan } = await borrow(agent);

    const { text } = await agent.post(reportPath(loan.id)).send({ type: 'lost_by_borrower' });

    expect(text).not.toContain(user._id.toString());
    expect((await storedState()).notifications).toEqual([]);
  });

  it('returns 409 for a repeated report and changes nothing more', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    await agent.post(reportPath(loan.id)).send(payload).expect(201);
    const before = await storedState();

    const { body } = await agent.post(reportPath(loan.id)).send(payload).expect(409);

    expect(body).toEqual({ error: expect.any(String) });
    expect(await storedState()).toEqual(before);
  });

  it("returns 404 for another member's loan and changes nothing", async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const { agent: other } = await signIn();
    const before = await storedState();

    await other.post(reportPath(loan.id)).send(payload).expect(404);

    expect(await storedState()).toEqual(before);
  });

  it('returns 404 for an unknown loan', async () => {
    const { agent } = await signIn();

    await agent.post(reportPath(new Types.ObjectId())).send(payload).expect(404);
  });

  it.each([
    ['an unknown type', { type: 'something_else' }],
    ['a missing type', {}],
    ['an object type', { type: { $ne: null } }],
    ['a type that is not handled yet', { type: 'damaged_by_borrower' }],
    ['a note over 2000 characters', { type: 'lost_by_borrower', note: 'a'.repeat(2001) }],
    ['a note that is not text', { type: 'lost_by_borrower', note: { $ne: null } }],
  ])('returns 400 for %s and changes nothing', async (_label, body) => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState();

    await agent.post(reportPath(loan.id)).send(body).expect(400);

    expect(await storedState()).toEqual(before);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for the malformed loan id %s',
    async (loanId) => {
      const { agent } = await signIn();

      await agent.post(reportPath(loanId)).send(payload).expect(400);
    },
  );

  it('returns 401 without login and changes nothing', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState();

    await request(app).post(reportPath(loan.id)).send(payload).expect(401);

    expect(await storedState()).toEqual(before);
  });

  it('accepts only one of two concurrent reports', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);

    const results = await Promise.all([
      agent.post(reportPath(loan.id)).send(payload),
      agent.post(reportPath(loan.id)).send(payload),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const stored = await storedState();
    expect(stored.reports).toHaveLength(1);
    expect(stored.books[0].status).toBe('lost');
  });

  it('rolls back the report and the loan when the book update fails', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState();
    let stagedLoan;
    vi.spyOn(Book.collection, 'updateOne').mockImplementationOnce(
      async (_filter, update, options) => {
        stagedLoan = await collection('loans').findOne(
          { _id: new Types.ObjectId(loan.id) },
          { session: options?.session },
        );
        expect(update.$set.status).toBe('lost');
        throw new Error('Forced book update failure');
      },
    );

    await agent
      .post(reportPath(loan.id))
      .send(payload)
      .expect(500, { error: 'Internal server error' });

    expect(stagedLoan).toMatchObject({ active: false });
    expect(await storedState()).toEqual(before);
  });
});
