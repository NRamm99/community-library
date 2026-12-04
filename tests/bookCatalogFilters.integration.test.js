import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const booksPath = '/api/books';
const roles = ['user', 'volunteer', 'admin'];
const visibleTitles = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];

describe('GET /api/books filters', () => {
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

  function addBook(title, genre, ageGroup, type, status) {
    return createBook({ title, genre, ageGroup, type, status, author: 'Test Author' });
  }

  // Six visible books and one lost book, so every filter has something to match and miss.
  async function addCatalog() {
    await addBook('b1', 'Krimi', 'Voksne', 'fiction', 'available');
    await addBook('b2', 'Krimi', 'Børn', 'fiction', 'on_loan');
    await addBook('b3', 'Roman', 'Voksne', 'fiction', 'needs_reshelving');
    await addBook('b4', 'Natur', 'Unge', 'nonfiction', 'available');
    await addBook('b5', 'Mad', 'Voksne', 'nonfiction', 'reported_missing');
    await addBook('b6', 'Billedbog', 'Børn', 'fiction', 'available');
    await addBook('lost', 'Krimi', 'Voksne', 'fiction', 'lost');
  }

  async function titlesFor(agent, query) {
    const { body } = await agent.get(booksPath).query(query).expect(200);
    return body.map(({ title }) => title).sort();
  }

  it.each([
    ['genre', { genre: 'Krimi' }, ['b1', 'b2']],
    ['ageGroup', { ageGroup: 'Børn' }, ['b2', 'b6']],
    ['bookType fiction', { bookType: 'fiction' }, ['b1', 'b2', 'b3', 'b6']],
    ['bookType nonfiction', { bookType: 'nonfiction' }, ['b4', 'b5']],
    ['status available', { status: 'available' }, ['b1', 'b4', 'b6']],
    ['status on_loan', { status: 'on_loan' }, ['b2']],
    ['status needs_reshelving', { status: 'needs_reshelving' }, ['b3']],
  ])('filters on %s alone', async (_name, query, expected) => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, query)).toEqual(expected);
  });

  it.each([
    ['genre and status', { genre: 'Krimi', status: 'available' }, ['b1']],
    ['genre and ageGroup', { genre: 'Krimi', ageGroup: 'Børn' }, ['b2']],
    [
      'bookType, ageGroup and status',
      { bookType: 'fiction', ageGroup: 'Voksne', status: 'available' },
      ['b1'],
    ],
    ['filters that match nothing together', { genre: 'Natur', status: 'on_loan' }, []],
  ])('combines %s so only books matching all of them are shown', async (_name, query, expected) => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, query)).toEqual(expected);
  });

  it('treats empty filter values as no filter', async () => {
    const agent = await signIn();
    await addCatalog();

    expect(await titlesFor(agent, { genre: '', ageGroup: '', bookType: '', status: '' })).toEqual(
      visibleTitles,
    );
  });

  it.each([
    ['genre', { genre: 'Fantasy' }],
    ['ageGroup', { ageGroup: 'Voksen' }],
    ['bookType', { bookType: 'poetry' }],
    ['status', { status: 'sold' }],
  ])('returns 400 for an unknown %s value', async (_name, query) => {
    const agent = await signIn();
    await addCatalog();

    const { body } = await agent.get(booksPath).query(query).expect(400);

    expect(body).toEqual({ error: expect.any(String) });
  });

  it('returns 400 when a filter is given twice', async () => {
    const agent = await signIn();
    await addCatalog();

    await agent.get(`${booksPath}?genre=Krimi&genre=Mad`).expect(400);
  });

  it('does not treat operator syntax in a filter as a query', async () => {
    const agent = await signIn();
    await addCatalog();

    const { body } = await agent.get(`${booksPath}?genre[$ne]=Krimi`).expect(200);

    expect(body.map(({ title }) => title).sort()).toEqual(visibleTitles);
  });

  it.each(roles)('returns 400 for status=lost for a %s', async (role) => {
    const agent = await signIn(role);
    await addCatalog();

    await agent.get(booksPath).query({ status: 'lost' }).expect(400);
  });

  it('returns 400 for status=reported_missing for a user', async () => {
    const agent = await signIn('user');
    await addCatalog();

    await agent.get(booksPath).query({ status: 'reported_missing' }).expect(400);
  });

  it.each(['volunteer', 'admin'])('shows the missing books to a %s', async (role) => {
    const agent = await signIn(role);
    await addCatalog();

    expect(await titlesFor(agent, { status: 'reported_missing' })).toEqual(['b5']);
  });

  it('never shows a lost book, whatever the filters are', async () => {
    const agent = await signIn('admin');
    await addCatalog();

    expect(await titlesFor(agent, { genre: 'Krimi', ageGroup: 'Voksne' })).toEqual(['b1']);
  });

  it('returns 401 without a session even with filters', async () => {
    await addCatalog();

    await request(app)
      .get(booksPath)
      .query({ genre: 'Krimi' })
      .expect(401, { error: 'Authentication required' });
  });

  it('does not change any book', async () => {
    const agent = await signIn();
    await addCatalog();
    const books = getConnection().db.collection('books');
    const before = await books.find().sort({ _id: 1 }).toArray();

    await agent.get(booksPath).query({ genre: 'Krimi', status: 'available' }).expect(200);

    expect(await books.find().sort({ _id: 1 }).toArray()).toEqual(before);
  });
});
