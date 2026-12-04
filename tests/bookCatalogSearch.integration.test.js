import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Book } from '../src/models/book.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const booksPath = '/api/books';

describe('GET /api/books search', () => {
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

  function addBook(title, author, genre = 'Roman', status = 'available') {
    return createBook({ title, author, genre, status, ageGroup: 'Voksne', type: 'fiction' });
  }

  async function addCatalog() {
    await addBook('Skovens stille sprog', 'Noah Lind', 'Natur');
    await addBook('Månen over Møllegade', 'Sofie Holm');
    await addBook('Østens vind', 'Iben Vester', 'Roman', 'on_loan');
    await addBook('Æblehaven', 'Lea Nørgaard', 'Natur');
    await addBook('Dr. Who', 'Skov Hansen', 'Krimi');
    await addBook('Skjult skov', 'Skjult Forfatter', 'Roman', 'lost');
  }

  async function titlesFor(agent, query) {
    const { body } = await agent.get(booksPath).query(query).expect(200);
    return body.map(({ title }) => title).sort();
  }

  it.each([
    ['part of a title', 'stille', ['Skovens stille sprog']],
    ['part of an author', 'Nørg', ['Æblehaven']],
    ['upper case letters', 'MØLLE', ['Månen over Møllegade']],
    ['lower case æ', 'æble', ['Æblehaven']],
    ['lower case ø', 'østens', ['Østens vind']],
    ['a title or an author', 'skov', ['Dr. Who', 'Skovens stille sprog']],
  ])('finds books on %s', async (_name, q, expected) => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { q })).toEqual(expected);
  });

  it('returns 200 and an empty list when nothing matches', async () => {
    const agent = await signIn();
    await addCatalog();

    const { body } = await agent.get(booksPath).query({ q: 'zzzz' }).expect(200);

    expect(body).toEqual([]);
  });

  it('never finds a lost book', async () => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { q: 'Skjult' })).toEqual([]);
  });

  it.each([
    ['.*', []],
    ['S.ov', []],
    ['(', []],
    ['[a-z]+', []],
    ['Dr. W', ['Dr. Who']],
  ])('uses %j as plain text and not as a pattern', async (q, expected) => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { q })).toEqual(expected);
  });

  it('ignores a q[$ne] parameter instead of using it as an operator', async () => {
    const agent = await signIn();
    await addCatalog();

    const all = await titlesFor(agent, {});

    expect(await titlesFor(agent, { 'q[$ne]': 'zzzz' })).toEqual(all);
  });

  it('combines the search with the filters', async () => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { q: 'skov', genre: 'Natur' })).toEqual(['Skovens stille sprog']);
    expect(await titlesFor(agent, { q: 'skov', status: 'on_loan' })).toEqual([]);
  });

  it('shows all books when the search text is empty', async () => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { q: '' })).toEqual(await titlesFor(agent, {}));
  });

  it('returns 400 for a search text longer than 100 characters and changes nothing', async () => {
    const agent = await signIn();
    await addCatalog();
    const before = await Book.countDocuments();

    const { body } = await agent
      .get(booksPath)
      .query({ q: 'a'.repeat(101) })
      .expect(400);

    expect(body).toHaveProperty('error');
    expect(await Book.countDocuments()).toBe(before);
  });

  it('returns 400 when q is given more than once', async () => {
    const agent = await signIn();

    await agent.get(`${booksPath}?q=a&q=b`).expect(400);
  });

  it('returns 401 when the member is not logged in', async () => {
    await request(app).get(booksPath).query({ q: 'skov' }).expect(401);
  });
});
