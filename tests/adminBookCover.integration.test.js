import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const booksPath = '/api/admin/books';
const oldCover = 'https://example.test/old.jpg';
const newCover = 'https://example.test/new.jpg';

describe('admin book cover update', () => {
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

  async function signIn(role = 'admin') {
    const email = `${randomUUID()}@example.test`;
    const member = await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return { agent, member };
  }

  function addBook(overrides = {}) {
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      coverUrl: oldCover,
      status: 'available',
      ...overrides,
    });
  }

  function storedBooks() {
    return getConnection().db.collection('books').find().sort({ _id: 1 }).toArray();
  }

  it('saves a new https cover and returns it', async () => {
    const { agent } = await signIn();
    const book = await addBook();
    const [before] = await storedBooks();

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ coverUrl: newCover })
      .expect(200);

    expect(body).toMatchObject({ id: book._id.toString(), coverUrl: newCover });
    expect(await storedBooks()).toEqual([{ ...before, coverUrl: newCover }]);
  });

  it('shows the new cover in the catalog and on the book page for a member', async () => {
    const { agent: admin } = await signIn();
    const { agent: member } = await signIn('user');
    const book = await addBook();

    await admin.patch(`${booksPath}/${book._id}`).send({ coverUrl: newCover }).expect(200);

    const { body: catalog } = await member.get('/api/books').expect(200);
    expect(catalog.find((entry) => entry.id === book._id.toString()).coverUrl).toBe(newCover);
    const { body: page } = await member.get(`/api/books/${book._id}`).expect(200);
    expect(page.coverUrl).toBe(newCover);
  });

  it('adds a cover to a book that has none', async () => {
    const { agent } = await signIn();
    const book = await addBook({ coverUrl: undefined });

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ coverUrl: newCover })
      .expect(200);

    expect(body.coverUrl).toBe(newCover);
    expect((await storedBooks())[0].coverUrl).toBe(newCover);
  });

  it('keeps status, shelf and the active loan when the cover changes, without revealing the borrower', async () => {
    const { agent, member } = await signIn();
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    const book = await addBook({ status: 'on_loan', shelfId: shelf._id });
    await createLoan({ book: book._id, borrower: member._id });
    const loansBefore = await getConnection().db.collection('loans').find().toArray();

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ coverUrl: newCover })
      .expect(200);

    expect(body).toMatchObject({
      status: 'on_loan',
      shelf: { code: 'A02', genre: 'Romaner' },
    });
    expect(JSON.stringify(body)).not.toContain(member._id.toString());
    expect(await getConnection().db.collection('loans').find().toArray()).toEqual(loansBefore);
    expect((await storedBooks())[0]).toMatchObject({ status: 'on_loan', shelfId: shelf._id });
  });

  it('updates the cover together with another editable field', async () => {
    const { agent } = await signIn();
    const book = await addBook();

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ title: 'Ny titel', coverUrl: newCover })
      .expect(200);

    expect(body).toMatchObject({ title: 'Ny titel', coverUrl: newCover });
  });

  it.each([
    ['an http address', { coverUrl: 'http://example.test/cover.jpg' }],
    ['an ftp address', { coverUrl: 'ftp://example.test/cover.jpg' }],
    ['a javascript address', { coverUrl: 'javascript:alert(1)' }],
    ['plain text', { coverUrl: 'not a url' }],
    ['an empty string', { coverUrl: '' }],
    ['null', { coverUrl: null }],
    ['a number', { coverUrl: 12 }],
    ['a query operator', { coverUrl: { $ne: null } }],
    ['an address over 500 characters', { coverUrl: `https://example.test/${'a'.repeat(500)}` }],
    ['a valid cover mixed with an invalid title', { coverUrl: newCover, title: '' }],
  ])('returns 400 for %s and changes nothing', async (_label, input) => {
    const { agent } = await signIn();
    const book = await addBook();
    const before = await storedBooks();

    const { body } = await agent.patch(`${booksPath}/${book._id}`).send(input).expect(400);

    expect(body).toEqual({ error: expect.any(String) });
    expect(await storedBooks()).toEqual(before);
  });

  it('returns 401 without login and changes nothing', async () => {
    const book = await addBook();
    const before = await storedBooks();

    await request(app).patch(`${booksPath}/${book._id}`).send({ coverUrl: newCover }).expect(401);

    expect(await storedBooks()).toEqual(before);
  });

  it.each(['user', 'volunteer'])('returns 403 when a %s changes a cover', async (role) => {
    const { agent } = await signIn(role);
    const book = await addBook();
    const before = await storedBooks();

    await agent.patch(`${booksPath}/${book._id}`).send({ coverUrl: newCover }).expect(403);

    expect(await storedBooks()).toEqual(before);
  });

  it('returns 404 when the book does not exist', async () => {
    const { agent } = await signIn();

    const { body } = await agent
      .patch(`${booksPath}/65f0c0ffee0000000000abcd`)
      .send({ coverUrl: newCover })
      .expect(404);

    expect(body).toEqual({ error: expect.any(String) });
  });
});
