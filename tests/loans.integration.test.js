import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const loansPath = (bookId) => `/api/books/${bookId}/loans`;

describe('POST /api/books/:bookId/loans', () => {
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

  async function signIn(role = 'user', name = 'Test Member') {
    const email = `${randomUUID()}@example.test`;
    const user = await createUser({ email, passwordHash, role, name });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return { agent, user };
  }

  function addBook(overrides = {}) {
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'available',
      ...overrides,
    });
  }

  function loans() {
    return getConnection().db.collection('loans');
  }

  async function statusOf(bookId) {
    return (await Book.findById(bookId).lean()).status;
  }

  it('lends an available book and returns 201 with the loan', async () => {
    const { agent, user } = await signIn();
    const book = await addBook();

    const response = await agent.post(loansPath(book._id)).expect(201);

    expect(response.body).toEqual({
      id: expect.any(String),
      bookId: book._id.toString(),
      loanedAt: expect.any(String),
      returnedAt: null,
      active: true,
    });
    expect(await statusOf(book._id)).toBe('on_loan');
    const stored = await loans().find().toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0]._id.toString()).toBe(response.body.id);
    expect(stored[0].book).toEqual(book._id);
    expect(stored[0].borrower).toEqual(user._id);
    expect(stored[0].loanedAt.toISOString()).toBe(response.body.loanedAt);
    expect(stored[0].returnedAt).toBeNull();
    expect(stored[0].active).toBe(true);
  });

  it('lets a volunteer borrow a book like any member', async () => {
    const { agent } = await signIn('volunteer');
    const book = await addBook();

    await agent.post(loansPath(book._id)).expect(201);

    expect(await statusOf(book._id)).toBe('on_loan');
  });

  it.each(['on_loan', 'needs_reshelving', 'reported_missing'])(
    'returns 409 and changes nothing when the book is %s',
    async (status) => {
      const { agent } = await signIn();
      const book = await addBook({ status });

      await agent.post(loansPath(book._id)).expect(409, { error: 'Book is not available' });

      expect(await statusOf(book._id)).toBe(status);
      expect(await loans().countDocuments()).toBe(0);
    },
  );

  it.each(['user', 'volunteer'])(
    'returns 404 for a lost book to a %s and creates no loan',
    async (role) => {
      const { agent } = await signIn(role);
      const book = await addBook({ status: 'lost' });

      await agent.post(loansPath(book._id)).expect(404, { error: 'Book not found' });

      expect(await statusOf(book._id)).toBe('lost');
      expect(await loans().countDocuments()).toBe(0);
    },
  );

  it('returns 404 for an unknown book', async () => {
    const { agent } = await signIn();

    await agent.post(loansPath('65f0c0ffee0000000000abcd')).expect(404, {
      error: 'Book not found',
    });

    expect(await loans().countDocuments()).toBe(0);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for the invalid book id %s',
    async (bookId) => {
      const { agent } = await signIn();

      await agent.post(loansPath(bookId)).expect(400, { error: 'Invalid book id' });

      expect(await loans().countDocuments()).toBe(0);
    },
  );

  it('returns 401 and changes nothing when not logged in', async () => {
    const book = await addBook();

    await request(app).post(loansPath(book._id)).expect(401, { error: 'Authentication required' });

    expect(await statusOf(book._id)).toBe('available');
    expect(await loans().countDocuments()).toBe(0);
  });

  it('lets only one of two members borrow the same book at the same time', async () => {
    const [first, second] = await Promise.all([signIn(), signIn()]);
    const book = await addBook();

    const responses = await Promise.all([
      first.agent.post(loansPath(book._id)),
      second.agent.post(loansPath(book._id)),
    ]);

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await statusOf(book._id)).toBe('on_loan');
    expect(await loans().countDocuments({ book: book._id, active: true })).toBe(1);
  });

  it('does not reveal the borrower to another member', async () => {
    const borrower = await signIn('user', 'Maja Lund');
    const other = await signIn();
    const book = await addBook();
    await borrower.agent.post(loansPath(book._id)).expect(201);

    const details = await other.agent.get(`/api/books/${book._id}`).expect(200);
    const conflict = await other.agent.post(loansPath(book._id)).expect(409);

    expect(details.body.status).toBe('on_loan');
    expect(JSON.stringify(details.body)).not.toMatch(/Maja|borrower/);
    expect(JSON.stringify(conflict.body)).not.toMatch(/Maja|borrower/);
  });
});
