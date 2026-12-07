import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan, prepareLoans } from '../src/repositories/loanRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const myLoansPath = '/api/me/loans';
const loanFields = [
  'author',
  'bookId',
  'coverUrl',
  'id',
  'loanedAt',
  'pingCount',
  'shelf',
  'title',
];

describe('GET /api/me/loans', () => {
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

  async function addMember(name, role = 'user') {
    const email = `${randomUUID()}@example.test`;
    const member = await createUser({ email, passwordHash, role, name });
    return { ...member, email };
  }

  async function signIn(role = 'user', name = 'Maja Lund') {
    const member = await addMember(name, role);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: member.email, password }).expect(200);
    return { agent, member };
  }

  async function addShelf(code, genre) {
    await seedShelves([{ code, genre }]);
    return findByCode(code);
  }

  function addBook(title, overrides = {}) {
    return createBook({
      title,
      author: 'Sofie Holm',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'on_loan',
      ...overrides,
    });
  }

  async function lend(book, borrower, loanedAt) {
    await prepareLoans();
    return createLoan({ book: book._id, borrower: borrower._id, loanedAt });
  }

  function loans() {
    return getConnection().db.collection('loans');
  }

  it('returns only the active loans of the signed-in member', async () => {
    const { agent, member } = await signIn();
    const other = await addMember('Elias Brandt');
    const shelf = await addShelf('A03', 'Romaner');
    const mine = await addBook('Månen over Møllegade', {
      coverUrl: 'https://covers.example.test/maanen.jpg',
      shelfId: shelf._id,
    });
    const returned = await addBook('Stille vand', { status: 'available' });
    const others = await addBook('Natten har øjne');
    const loan = await lend(mine, member, new Date('2026-11-04T10:00:00Z'));
    await lend(others, other);
    await loans().insertOne({
      book: returned._id,
      borrower: member._id,
      loanedAt: new Date('2026-01-01T10:00:00Z'),
      returnedAt: new Date('2026-01-10T10:00:00Z'),
      active: false,
    });

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body).toEqual([
      {
        id: loan._id.toString(),
        bookId: mine._id.toString(),
        title: 'Månen over Møllegade',
        author: 'Sofie Holm',
        coverUrl: 'https://covers.example.test/maanen.jpg',
        loanedAt: '2026-11-04T10:00:00.000Z',
        shelf: { code: 'A03', genre: 'Romaner' },
        pingCount: 0,
      },
    ]);
  });

  it('lists the newest loan first', async () => {
    const { agent, member } = await signIn();
    await lend(await addBook('Natten har øjne'), member, new Date('2026-10-29T10:00:00Z'));
    await lend(await addBook('Månen over Møllegade'), member, new Date('2026-11-04T10:00:00Z'));

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body.map(({ title }) => title)).toEqual(['Månen over Møllegade', 'Natten har øjne']);
  });

  it('returns no shelf and no cover for a book without them', async () => {
    const { agent, member } = await signIn();
    await lend(await addBook('Natten har øjne'), member);

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body[0]).toMatchObject({ shelf: null, coverUrl: null });
  });

  it('never reveals who borrowed the book', async () => {
    const { agent, member } = await signIn();
    await lend(await addBook('Natten har øjne'), member);

    const { body, text } = await agent.get(myLoansPath).expect(200);

    expect(Object.keys(body[0]).sort()).toEqual(loanFields);
    expect(text).not.toContain(member._id.toString());
    expect(text).not.toContain(member.email);
  });

  it('returns an empty list for a member without loans', async () => {
    const { agent } = await signIn();

    await agent.get(myLoansPath).expect(200, []);
  });

  it.each(['volunteer', 'admin'])('returns their own loans for the role %s', async (role) => {
    const { agent, member } = await signIn(role);
    await lend(await addBook('Natten har øjne'), member);

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body.map(({ title }) => title)).toEqual(['Natten har øjne']);
  });

  it('prevents caching and does not change any loan', async () => {
    const { agent, member } = await signIn();
    await lend(await addBook('Natten har øjne'), member);
    const before = await loans().find().toArray();

    const response = await agent.get(myLoansPath).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(await loans().find().toArray()).toEqual(before);
  });

  it('returns 401 without a session', async () => {
    await request(app).get(myLoansPath).expect(401, { error: 'Authentication required' });
  });
});
