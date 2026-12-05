import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const day = 24 * 60 * 60 * 1000;
const pingsPath = (bookId) => `/api/books/${bookId}/pings`;

describe('POST /api/books/:bookId/pings', () => {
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

  function collection(name) {
    return getConnection().db.collection(name);
  }

  function addUser(role = 'user', name = 'Test Member') {
    return createUser({
      email: `${randomUUID()}@example.test`,
      name,
      passwordHash,
      role,
    });
  }

  async function signIn(role = 'user') {
    const user = await addUser(role);
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: user.email, password })
      .expect(200);
    const cookie = login.headers['set-cookie'].map((value) => value.split(';')[0]).join('; ');
    return { agent, user, cookie };
  }

  function addBook(status = 'on_loan') {
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status,
    });
  }

  async function borrowedBook({ days = 31, active = true, borrower } = {}) {
    const member = borrower ?? (await addUser('user', 'Private Borrower'));
    const book = await addBook();
    const loan = await createLoan({
      book: book._id,
      borrower: member._id,
      loanedAt: new Date(Date.now() - days * day),
      active,
      returnedAt: active ? null : new Date(),
    });
    return { book, loan, borrower: member };
  }

  function storedPings() {
    return collection('pings').find().sort({ _id: 1 }).toArray();
  }

  async function libraryState() {
    return {
      books: await collection('books').find().sort({ _id: 1 }).toArray(),
      loans: await collection('loans').find().sort({ _id: 1 }).toArray(),
    };
  }

  function expectAnonymous(response, borrower) {
    for (const secret of [borrower._id.toString(), borrower.name, borrower.email]) {
      expect(response.text).not.toContain(secret);
    }
  }

  it.each(['user', 'volunteer', 'admin'])(
    'lets a %s ping an old active loan without revealing its borrower',
    async (role) => {
      const { agent, user } = await signIn(role);
      const { book, loan, borrower } = await borrowedBook();
      const before = await libraryState();

      const response = await agent.post(pingsPath(book._id)).expect(201);

      expect(response.body).toEqual({ id: expect.any(String), createdAt: expect.any(String) });
      expectAnonymous(response, borrower);
      const [stored] = await storedPings();
      expect(await storedPings()).toHaveLength(1);
      expect(stored._id.toString()).toBe(response.body.id);
      expect(stored.loan).toEqual(loan._id);
      expect(stored.sender).toEqual(user._id);
      expect(stored.createdAt.toISOString()).toBe(response.body.createdAt);
      expect(await libraryState()).toEqual(before);
    },
  );

  // ASSUMPTION: repeated successful requests return the existing ping with status 200.
  it('returns the original ping on repeat and stores no duplicate', async () => {
    const { agent } = await signIn();
    const { book, borrower } = await borrowedBook();
    const before = await libraryState();

    const first = await agent.post(pingsPath(book._id)).expect(201);
    const second = await agent.post(pingsPath(book._id)).expect(200);

    expect(second.body).toEqual(first.body);
    expect(Object.keys(second.body).sort()).toEqual(['createdAt', 'id']);
    expectAnonymous(second, borrower);
    expect(await storedPings()).toHaveLength(1);
    expect(await libraryState()).toEqual(before);
  });

  // ASSUMPTION: simultaneous requests have one creation (201) and idempotent repeats (200).
  it('stores one ping when the same logged-in member sends simultaneous requests', async () => {
    const { cookie, user } = await signIn();
    const { book, loan, borrower } = await borrowedBook();
    const before = await libraryState();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post(pingsPath(book._id)).set('Cookie', cookie)),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201]);
    for (const response of responses) {
      expect(response.body).toEqual(responses[0].body);
      expect(Object.keys(response.body).sort()).toEqual(['createdAt', 'id']);
      expectAnonymous(response, borrower);
    }
    const stored = await storedPings();
    expect(stored).toHaveLength(1);
    expect(stored[0].loan).toEqual(loan._id);
    expect(stored[0].sender).toEqual(user._id);
    expect(await libraryState()).toEqual(before);
  });

  it('returns 409 for a loan younger than 30 days and changes nothing', async () => {
    const { agent } = await signIn();
    const { book, borrower } = await borrowedBook({ days: 29 });
    const before = await libraryState();

    const response = await agent.post(pingsPath(book._id)).expect(409);

    expect(response.body).toEqual({ error: expect.any(String) });
    expectAnonymous(response, borrower);
    expect(await storedPings()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('returns 409 when a member tries to ping their own loan and changes nothing', async () => {
    const { agent, user } = await signIn();
    const { book } = await borrowedBook({ borrower: user });
    const before = await libraryState();

    const response = await agent.post(pingsPath(book._id)).expect(409);

    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await storedPings()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it.each(['available', 'on_loan', 'needs_reshelving', 'reported_missing'])(
    'returns 409 without an active loan when the book is %s',
    async (status) => {
      const { agent } = await signIn();
      const book = await addBook(status);
      const before = await libraryState();

      const response = await agent.post(pingsPath(book._id)).expect(409);

      expect(response.body).toEqual({ error: expect.any(String) });
      expect(await storedPings()).toEqual([]);
      expect(await libraryState()).toEqual(before);
    },
  );

  it('ignores a loan that has already ended and changes nothing', async () => {
    const { agent } = await signIn();
    const { book, borrower } = await borrowedBook({ active: false });
    const before = await libraryState();

    const response = await agent.post(pingsPath(book._id)).expect(409);

    expect(response.body).toEqual({ error: expect.any(String) });
    expectAnonymous(response, borrower);
    expect(await storedPings()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for malformed book id %s without creating a ping',
    async (bookId) => {
      const { agent } = await signIn();
      await borrowedBook();
      const before = await libraryState();

      const response = await agent.post(pingsPath(bookId)).expect(400);

      expect(response.body).toEqual({ error: expect.any(String) });
      expect(await storedPings()).toEqual([]);
      expect(await libraryState()).toEqual(before);
    },
  );

  it('returns 404 for an unknown book without changing existing loans', async () => {
    const { agent } = await signIn();
    await borrowedBook();
    const before = await libraryState();

    const response = await agent.post(pingsPath('65f0c0ffee0000000000abcd')).expect(404);

    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await storedPings()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it.each(['user', 'volunteer'])(
    'returns 404 for a lost book to a %s without revealing its existence',
    async (role) => {
      const { agent } = await signIn(role);
      const book = await addBook('lost');
      const before = await libraryState();

      const response = await agent.post(pingsPath(book._id)).expect(404);

      expect(response.body).toEqual({ error: expect.any(String) });
      expect(response.text).not.toContain(book.title);
      expect(await storedPings()).toEqual([]);
      expect(await libraryState()).toEqual(before);
    },
  );

  it('returns 401 without a session and changes nothing', async () => {
    const { book, borrower } = await borrowedBook();
    const before = await libraryState();

    const response = await request(app).post(pingsPath(book._id)).expect(401);

    expect(response.body).toEqual({ error: expect.any(String) });
    expectAnonymous(response, borrower);
    expect(await storedPings()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('lets different members each ping the same loan once', async () => {
    const first = await signIn();
    const second = await signIn();
    const { book, loan } = await borrowedBook();
    const before = await libraryState();

    const firstPing = await first.agent.post(pingsPath(book._id)).expect(201);
    const secondPing = await second.agent.post(pingsPath(book._id)).expect(201);

    expect(firstPing.body.id).not.toBe(secondPing.body.id);
    const stored = await storedPings();
    expect(stored).toHaveLength(2);
    expect(stored.map(({ loan: id }) => id)).toEqual([loan._id, loan._id]);
    expect(stored.map(({ sender }) => sender.toString()).sort()).toEqual(
      [first.user._id.toString(), second.user._id.toString()].sort(),
    );
    expect(await libraryState()).toEqual(before);
  });

  it('lets the same member ping a later eligible loan of the same book', async () => {
    const { agent } = await signIn();
    const { book, loan, borrower } = await borrowedBook({ days: 61 });
    const first = await agent.post(pingsPath(book._id)).expect(201);
    await collection('loans').updateOne(
      { _id: loan._id },
      { $set: { active: false, returnedAt: new Date(Date.now() - 32 * day) } },
    );
    const nextLoan = await createLoan({
      book: book._id,
      borrower: borrower._id,
      loanedAt: new Date(Date.now() - 31 * day),
    });
    const before = await libraryState();

    const second = await agent.post(pingsPath(book._id)).expect(201);

    expect(second.body.id).not.toBe(first.body.id);
    expect((await storedPings()).map(({ loan: id }) => id)).toEqual([loan._id, nextLoan._id]);
    expect(await libraryState()).toEqual(before);
  });
});
