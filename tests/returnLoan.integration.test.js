import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { Loan } from '../src/models/loan.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const returnPath = (loanId) => `/api/loans/${loanId}/return`;
const borrowPath = (bookId) => `/api/books/${bookId}/loans`;

describe('POST /api/loans/:loanId/return', () => {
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

  async function signIn(role = 'user') {
    const email = `${randomUUID()}@example.test`;
    await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return agent;
  }

  async function borrow(agent) {
    const book = await createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'available',
    });
    const { body } = await agent.post(borrowPath(book._id)).expect(201);
    return body;
  }

  async function storedState(bookId) {
    return {
      book: await Book.findById(bookId).lean(),
      loans: await Loan.find({ book: bookId }).sort({ _id: 1 }).lean(),
    };
  }

  it.each(['user', 'volunteer', 'admin'])('returns the active loan of a %s', async (role) => {
    const owner = await signIn(role);
    const loan = await borrow(owner);

    const { body } = await owner.post(returnPath(loan.id)).expect(200);

    const { book, loans } = await storedState(loan.bookId);
    expect(loans).toHaveLength(1);
    const [closedLoan] = loans;
    expect(closedLoan).toMatchObject({ active: false, returnedAt: expect.any(Date) });
    // ASSUMPTION: The return response uses the same public fields as borrowing.
    expect(body).toEqual({
      ...loan,
      active: false,
      returnedAt: closedLoan.returnedAt.toISOString(),
    });
    expect(book.status).toBe('available');
    await owner.get('/api/me/loans').expect(200, []);
    const details = await owner.get(`/api/books/${loan.bookId}`).expect(200);
    expect(details.body.status).toBe('available');
  });

  it('returns the same 404 for another member’s loan and an unknown loan', async () => {
    const owner = await signIn();
    const other = await signIn('admin');
    const loan = await borrow(owner);
    const before = await storedState(loan.bookId);

    await other.post(returnPath(loan.id)).expect(404, { error: 'Loan not found' });
    await other.post(returnPath(new Types.ObjectId())).expect(404, { error: 'Loan not found' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('returns 409 without changing the book or loans after the book was borrowed again', async () => {
    const owner = await signIn();
    const nextBorrower = await signIn();
    const loan = await borrow(owner);
    await owner.post(returnPath(loan.id)).expect(200);
    await nextBorrower.post(borrowPath(loan.bookId)).expect(201);
    const before = await storedState(loan.bookId);

    await owner.post(returnPath(loan.id)).expect(409, { error: 'Loan already returned' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('rolls back the return if the book is no longer on loan', async () => {
    // ASSUMPTION: An inconsistent book status gives a conflict and is preserved.
    const owner = await signIn();
    const loan = await borrow(owner);
    await Book.updateOne({ _id: loan.bookId }, { $set: { status: 'lost' } });
    const before = await storedState(loan.bookId);

    await owner.post(returnPath(loan.id)).expect(409, { error: 'Book is not on loan' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });

  it('accepts only one of two concurrent returns of the same loan', async () => {
    const owner = await signIn();
    const loan = await borrow(owner);

    const responses = await Promise.all([
      owner.post(returnPath(loan.id)),
      owner.post(returnPath(loan.id)),
    ]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { book, loans } = await storedState(loan.bookId);
    expect(book.status).toBe('available');
    const success = responses.find(({ status }) => status === 200);
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({
      active: false,
      returnedAt: new Date(success.body.returnedAt),
    });
  });

  it('returns 400 for an invalid loan id', async () => {
    const owner = await signIn();
    await owner.post(returnPath('not-an-id')).expect(400, { error: 'Invalid loan id' });
  });

  it('returns 401 without a session and preserves the loan and book', async () => {
    const owner = await signIn();
    const loan = await borrow(owner);
    const before = await storedState(loan.bookId);

    await request(app).post(returnPath(loan.id)).expect(401, { error: 'Authentication required' });

    expect(await storedState(loan.bookId)).toEqual(before);
  });
});
