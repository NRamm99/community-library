import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const booksPath = '/api/books';
const roles = ['user', 'volunteer', 'admin'];
const allStatuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing', 'lost'];

describe('GET /api/books status and shelf', () => {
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

  function addBook(title, status, shelfId) {
    return createBook({
      title,
      status,
      shelfId,
      author: 'Test Author',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
    });
  }

  async function addBookInEveryStatus() {
    for (const status of allStatuses) await addBook(status, status);
  }

  async function addShelf(code, genre) {
    await seedShelves([{ code, genre }]);
    return findByCode(code);
  }

  it.each(roles)(
    'gives a %s every visible book with its stored status and leaves out the lost book',
    async (role) => {
      const agent = await signIn(role);
      await addBookInEveryStatus();

      const { body } = await agent.get(booksPath).expect(200);

      expect(Object.fromEntries(body.map(({ title, status }) => [title, status]))).toEqual({
        available: 'available',
        on_loan: 'on_loan',
        needs_reshelving: 'needs_reshelving',
        reported_missing: 'reported_missing',
      });
    },
  );

  it('sends the same catalog to every role', async () => {
    await addBookInEveryStatus();
    const catalogs = [];

    for (const role of roles) {
      const agent = await signIn(role);
      catalogs.push((await agent.get(booksPath).expect(200)).body);
    }

    expect(catalogs[1]).toEqual(catalogs[0]);
    expect(catalogs[2]).toEqual(catalogs[0]);
  });

  it('includes the shelf code and genre of a book on a shelf', async () => {
    const agent = await signIn();
    const shelf = await addShelf('B01', 'Natur og fagbøger');
    await addBook('On a shelf', 'available', shelf._id);

    const { body } = await agent.get(booksPath).expect(200);

    expect(body[0].shelf).toEqual({ code: 'B01', genre: 'Natur og fagbøger' });
    expect(Object.keys(body[0]).sort()).toEqual([
      'author',
      'coverUrl',
      'id',
      'shelf',
      'status',
      'title',
    ]);
  });

  it('returns a null shelf for a book without a shelf', async () => {
    const agent = await signIn();
    await addBook('Waiting for a shelf', 'needs_reshelving');

    const { body } = await agent.get(booksPath).expect(200);

    expect(body[0].shelf).toBeNull();
  });

  it('does not reveal the borrower of a borrowed book', async () => {
    const agent = await signIn();
    const borrowed = await addBook('Borrowed book', 'on_loan');
    const books = getConnection().db.collection('books');
    await books.updateOne(
      { _id: borrowed._id },
      {
        $set: {
          borrowerId: 'borrower-id-123',
          borrowerName: 'Secret Borrower',
          borrowerEmail: 'secret.borrower@example.test',
          loan: { borrowerId: 'borrower-id-123', borrowerName: 'Secret Borrower' },
        },
      },
    );

    const { body, text } = await agent.get(booksPath).expect(200);

    for (const secret of ['borrower-id-123', 'Secret Borrower', 'secret.borrower@example.test']) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(body[0]).sort()).toEqual([
      'author',
      'coverUrl',
      'id',
      'shelf',
      'status',
      'title',
    ]);
  });

  it('does not change any book', async () => {
    const agent = await signIn();
    const shelf = await addShelf('A02', 'Romaner');
    await addBook('On a shelf', 'available', shelf._id);
    await addBook('Borrowed book', 'on_loan');
    const books = getConnection().db.collection('books');
    const before = await books.find().sort({ _id: 1 }).toArray();

    await agent.get(booksPath).expect(200);

    expect(await books.find().sort({ _id: 1 }).toArray()).toEqual(before);
  });
});
