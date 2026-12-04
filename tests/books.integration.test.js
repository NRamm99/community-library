import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const booksPath = '/api/books';

describe('GET /api/books', () => {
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

  function addBook(title, status, coverUrl) {
    return createBook({
      title,
      status,
      coverUrl,
      author: 'Test Author',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
    });
  }

  it('returns both available and borrowed books with only the catalog fields', async () => {
    const agent = await signIn();
    const available = await addBook(
      'Available book',
      'available',
      'https://example.test/cover.jpg',
    );
    const borrowed = await addBook('Borrowed book', 'on_loan');
    const collection = getConnection().db.collection('books');
    const savedBooks = await collection.find().sort({ _id: 1 }).toArray();

    const { body } = await agent.get(booksPath).expect(200);
    expect(body).toHaveLength(2);
    expect(body).toEqual(
      expect.arrayContaining([
        {
          id: available._id.toString(),
          title: available.title,
          author: available.author,
          coverUrl: available.coverUrl,
          status: 'available',
          shelf: null,
        },
        {
          id: borrowed._id.toString(),
          title: borrowed.title,
          author: borrowed.author,
          coverUrl: null,
          status: 'on_loan',
          shelf: null,
        },
      ]),
    );
    expect(await collection.find().sort({ _id: 1 }).toArray()).toEqual(savedBooks);
  });

  it('returns an empty array for an empty catalog', async () => {
    const agent = await signIn();
    await agent.get(booksPath).expect(200, []);
  });

  it('returns 401 without a session', async () => {
    await request(app).get(booksPath).expect(401, { error: 'Authentication required' });
  });

  it.each(['user', 'volunteer', 'admin'])('excludes lost books for %s', async (role) => {
    const agent = await signIn(role);
    await addBook('Lost book', 'lost');
    await agent.get(booksPath).expect(200, []);
  });

  it('does not include a pending donation stored outside the books collection', async () => {
    const agent = await signIn();
    const donations = getConnection().db.collection('donations');
    await donations.insertOne({
      title: 'Pending donation',
      author: 'Test Author',
      status: 'pending',
    });

    await agent.get(booksPath).expect(200, []);
    expect(await donations.countDocuments({ status: 'pending' })).toBe(1);
  });
});
