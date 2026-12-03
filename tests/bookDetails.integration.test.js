import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('GET /api/books/:bookId', () => {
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

  async function addShelf(code, genre) {
    await seedShelves([{ code, genre }]);
    return findByCode(code);
  }

  it('returns 200 and all details of a book', async () => {
    const agent = await signIn();
    const shelf = await addShelf('A02', 'Romaner');
    const book = await addBook({
      publicationYear: 2023,
      description: 'En roman om det, vi arver.',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg',
      shelfId: shelf._id,
    });

    const { body } = await agent.get(`/api/books/${book._id}`).expect(200);

    expect(body).toEqual({
      id: book._id.toString(),
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: 2023,
      description: 'En roman om det, vi arver.',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg',
      status: 'available',
      shelf: { code: 'A02', genre: 'Romaner' },
    });
  });

  it('returns 200 and null for the optional details of a book that has none', async () => {
    const agent = await signIn();
    const book = await addBook();

    const { body } = await agent.get(`/api/books/${book._id}`).expect(200);

    expect(body).toMatchObject({
      title: 'Havet imellem os',
      publicationYear: null,
      description: null,
      coverUrl: null,
      shelf: null,
    });
  });

  it.each(['user', 'volunteer', 'admin'])(
    'sends the same status of a loaned book to a %s and nothing about the borrower',
    async (role) => {
      const agent = await signIn(role);
      const book = await addBook({ status: 'on_loan' });

      const { body } = await agent.get(`/api/books/${book._id}`).expect(200);

      expect(body.status).toBe('on_loan');
      expect(Object.keys(body).sort()).toEqual(
        [
          'ageGroup',
          'author',
          'coverUrl',
          'description',
          'genre',
          'id',
          'publicationYear',
          'shelf',
          'status',
          'title',
          'type',
        ].sort(),
      );
    },
  );

  it.each(['user', 'volunteer'])(
    'returns 404 for a lost book when the role is %s',
    async (role) => {
      const agent = await signIn(role);
      const book = await addBook({ status: 'lost' });

      const { body } = await agent.get(`/api/books/${book._id}`).expect(404);

      expect(body).toHaveProperty('error');
      expect(body).not.toHaveProperty('title');
    },
  );

  it('returns a lost book to an admin', async () => {
    const agent = await signIn('admin');
    const book = await addBook({ status: 'lost' });

    const { body } = await agent.get(`/api/books/${book._id}`).expect(200);

    expect(body.status).toBe('lost');
  });

  it('returns 404 for an id that no book has', async () => {
    const agent = await signIn();

    await agent.get('/api/books/65f0c0ffee0000000000abcd').expect(404);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for the invalid id %s',
    async (id) => {
      const agent = await signIn();

      await agent.get(`/api/books/${id}`).expect(400);
    },
  );

  it('returns 401 when the member is not logged in', async () => {
    const book = await addBook();

    await request(app).get(`/api/books/${book._id}`).expect(401);
  });

  it('changes nothing in the database', async () => {
    const agent = await signIn();
    const book = await addBook();
    const before = await Book.find().lean();

    await agent.get(`/api/books/${book._id}`).expect(200);
    await agent.get('/api/books/not-an-id').expect(400);

    expect(await Book.find().lean()).toEqual(before);
  });
});
