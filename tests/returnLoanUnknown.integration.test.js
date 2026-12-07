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

const returnPath = (loanId) => `/api/loans/${loanId}/return`;

describe('returning a loan without knowing the shelf', () => {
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
    return { loan, shelf };
  }

  async function storedState(bookId) {
    return {
      book: await collection('books').findOne({ _id: new Types.ObjectId(bookId) }),
      loans: await collection('loans')
        .find({ book: new Types.ObjectId(bookId) })
        .sort({ _id: 1 })
        .toArray(),
      shelves: await collection('shelves').find().sort({ _id: 1 }).toArray(),
    };
  }

  it.each(['user', 'volunteer', 'admin'])(
    'lets a %s return their own loan for reshelving while keeping its fixed shelf',
    async (role) => {
      const { agent, user } = await signIn(role);
      const { loan, shelf } = await borrow(agent);
      const before = await storedState(loan.bookId);

      const response = await agent
        .post(returnPath(loan.id))
        .send({ placement: 'unknown' })
        .expect(200);

      const stored = await storedState(loan.bookId);
      expect(stored.loans).toHaveLength(1);
      const [closedLoan] = stored.loans;
      expect(closedLoan).toEqual({
        ...before.loans[0],
        active: false,
        returnedAt: expect.any(Date),
      });
      expect(response.body).toEqual({
        ...loan,
        active: false,
        returnedAt: closedLoan.returnedAt.toISOString(),
      });
      expect(response.text).not.toContain(user._id.toString());
      expect(stored.book).toEqual({ ...before.book, status: 'needs_reshelving' });
      expect(stored.book.shelfId).toEqual(shelf._id);
      expect(stored.shelves).toEqual(before.shelves);
      await agent.get('/api/me/loans').expect(200, []);
      const catalog = await agent
        .get('/api/books')
        .query({ status: 'needs_reshelving' })
        .expect(200);
      expect(catalog.body).toContainEqual({
        id: loan.bookId,
        title: before.book.title,
        author: before.book.author,
        coverUrl: null,
        status: 'needs_reshelving',
        shelf: { code: shelf.code, genre: shelf.genre },
      });
      const details = await agent.get(`/api/books/${loan.bookId}`).expect(200);
      expect(details.body).toMatchObject({
        status: 'needs_reshelving',
        shelf: { code: shelf.code, genre: shelf.genre },
      });
      expect(catalog.text).not.toContain(user._id.toString());
      expect(details.text).not.toContain(user._id.toString());
    },
  );

  it.each(
    [
      null,
      '',
      'known',
      'available',
      'UNKNOWN',
      ' unknown ',
      true,
      false,
      1,
      {},
      [],
      ['unknown'],
    ].map((placement) => [placement]),
  )(
    'rejects explicitly supplied placement %j without changing the loan or book',
    async (placement) => {
      const { agent } = await signIn();
      const { loan } = await borrow(agent);
      const before = await storedState(loan.bookId);

      await agent
        .post(returnPath(loan.id))
        .send({ placement })
        .expect(400, { error: 'Invalid placement' });

      expect(await storedState(loan.bookId)).toEqual(before);
    },
  );

  it('uses the same 404 for another member’s loan and an unknown loan and changes nothing', async () => {
    const owner = await signIn();
    const other = await signIn('admin');
    const { loan } = await borrow(owner.agent);
    const before = await storedState(loan.bookId);

    await other.agent
      .post(returnPath(loan.id))
      .send({ placement: 'unknown' })
      .expect(404, { error: 'Loan not found' });
    await other.agent
      .post(returnPath(new Types.ObjectId()))
      .send({ placement: 'unknown' })
      .expect(404, { error: 'Loan not found' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('requires login and preserves the active loan, book and shelf', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState(loan.bookId);

    await request(app)
      .post(returnPath(loan.id))
      .send({ placement: 'unknown' })
      .expect(401, { error: 'Authentication required' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('returns 409 for a repeated return and preserves its original return time and book state', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    await agent.post(returnPath(loan.id)).send({ placement: 'unknown' }).expect(200);
    const before = await storedState(loan.bookId);

    await agent
      .post(returnPath(loan.id))
      .send({ placement: 'unknown' })
      .expect(409, { error: 'Loan already returned' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('rejects a malformed loan id without changing existing loans or books', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState(loan.bookId);

    await agent
      .post(returnPath('not-an-id'))
      .send({ placement: 'unknown' })
      .expect(400, { error: 'Invalid loan id' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('rolls back a staged loan closure when updating the reshelving status fails', async () => {
    const { agent } = await signIn();
    const { loan } = await borrow(agent);
    const before = await storedState(loan.bookId);
    let stagedLoan;
    let attemptedStatus;
    let usedTransaction = false;
    vi.spyOn(Book.collection, 'updateOne').mockImplementationOnce(
      async (_filter, update, options) => {
        const session = options?.session;
        usedTransaction = session?.inTransaction() === true;
        attemptedStatus = update?.$set?.status;
        stagedLoan = await collection('loans').findOne(
          { _id: new Types.ObjectId(loan.id) },
          { session },
        );
        throw new Error('Forced book update failure');
      },
    );

    await agent
      .post(returnPath(loan.id))
      .send({ placement: 'unknown' })
      .expect(500, { error: 'Internal server error' });

    expect(usedTransaction).toBe(true);
    expect(attemptedStatus).toBe('needs_reshelving');
    expect(stagedLoan).toMatchObject({ active: false, returnedAt: expect.any(Date) });
    expect(await storedState(loan.bookId)).toEqual(before);
  });
});
