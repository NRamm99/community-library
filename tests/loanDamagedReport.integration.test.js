import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const reportPath = (loanId) => `/api/loans/${loanId}/reports`;

describe('reporting a borrowed book damaged by the borrower', () => {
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

  const collection = (name) => getConnection().db.collection(name);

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

  it('saves the report with its note and leaves the loan and the book unchanged', async () => {
    const { agent, user } = await signIn();
    const { loan, book } = await borrow(agent);
    const before = await storedState();

    const { body } = await agent
      .post(reportPath(loan.id))
      .send({ type: 'damaged_by_borrower', note: 'Kaffe på side 12.' })
      .expect(201);

    const stored = await storedState();
    expect(stored.reports).toEqual([
      expect.objectContaining({
        type: 'damaged_by_borrower',
        note: 'Kaffe på side 12.',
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
      type: 'damaged_by_borrower',
      createdAt: stored.reports[0].createdAt.toISOString(),
    });
    expect(stored.loans).toEqual(before.loans);
    expect(stored.loans[0]).toMatchObject({ active: true });
    expect(stored.books).toEqual(before.books);
    expect(stored.books[0].status).toBe('on_loan');
  });

  it('saves a report without a note', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);

    await agent.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(201);

    expect((await storedState()).reports[0].note).toBeNull();
  });

  it('keeps the loan in Mine lån and the book on loan in the catalog', async () => {
    const { agent } = await signIn();
    const { loan, book } = await borrow(agent);
    const { agent: other } = await signIn();

    await agent.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(201);

    expect((await agent.get('/api/me/loans').expect(200)).body.map(({ id }) => id)).toEqual([
      loan.id,
    ]);
    expect((await other.get(`/api/books/${book._id}`).expect(200)).body.status).toBe('on_loan');
  });

  it('accepts a second report on the same loan', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);

    await agent.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(201);
    await agent.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(201);

    expect((await storedState()).reports).toHaveLength(2);
  });

  it('does not reveal the borrower in the answer and creates no notification', async () => {
    const { agent, user } = await signIn();
    const { loan } = await borrow(agent);

    const { text } = await agent
      .post(reportPath(loan.id))
      .send({ type: 'damaged_by_borrower' })
      .expect(201);

    expect(text).not.toContain(user._id.toString());
    expect((await storedState()).notifications).toEqual([]);
  });

  it("returns 404 for another member's loan and changes nothing", async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const { agent: other } = await signIn();
    const before = await storedState();

    await other.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(404);

    expect(await storedState()).toEqual(before);
  });

  it('returns 404 for an unknown loan', async () => {
    const { agent } = await signIn();

    await agent
      .post(reportPath(new Types.ObjectId()))
      .send({ type: 'damaged_by_borrower' })
      .expect(404);
  });

  it('returns 409 for a loan that has been returned and saves nothing', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    await agent.post(`/api/loans/${loan.id}/return`).expect(200);
    const before = await storedState();

    await agent.post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(409);

    expect(await storedState()).toEqual(before);
  });

  it.each([
    ['a note over 2000 characters', { type: 'damaged_by_borrower', note: 'a'.repeat(2001) }],
    ['a note that is not text', { type: 'damaged_by_borrower', note: { $ne: null } }],
    ['an object type', { type: { $ne: null } }],
    ['a type that is not handled yet', { type: 'damaged_at_loan' }],
  ])('returns 400 for %s and changes nothing', async (_label, body) => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState();

    await agent.post(reportPath(loan.id)).send(body).expect(400);

    expect(await storedState()).toEqual(before);
  });

  it('returns 400 for a malformed loan id', async () => {
    const { agent } = await signIn();

    await agent.post(reportPath('not-an-id')).send({ type: 'damaged_by_borrower' }).expect(400);
  });

  it('returns 401 without login and changes nothing', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState();

    await request(app).post(reportPath(loan.id)).send({ type: 'damaged_by_borrower' }).expect(401);

    expect(await storedState()).toEqual(before);
  });
});
