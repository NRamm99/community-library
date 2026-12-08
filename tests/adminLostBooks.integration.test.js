import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const lostPath = '/api/admin/books/lost';

describe('GET /api/admin/books/lost', () => {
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
    const user = await createUser({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
      name: 'Private Member',
    });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return { agent, user };
  }

  async function addBook(title, overrides = {}) {
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    return createBook({
      title,
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      shelfId: shelf._id,
      status: 'available',
      ...overrides,
    });
  }

  // The member loses the book through the real endpoints, so the report exists as in use.
  async function lostByBorrower(title) {
    const { agent: member, user } = await signIn('user');
    const book = await addBook(title);
    const { body: loan } = await member.post(`/api/books/${book._id}/loans`).expect(201);
    await member
      .post(`/api/loans/${loan.id}/reports`)
      .send({ type: 'lost_by_borrower', note: 'Private note' })
      .expect(201);
    return { book, user };
  }

  async function reportedMissing(title) {
    const { agent: member, user } = await signIn('user');
    const book = await addBook(title);
    const { body } = await member
      .post(`/api/books/${book._id}/reports`)
      .send({ type: 'not_on_shelf' })
      .expect(201);
    return { book, reportId: body.id, user };
  }

  async function resolve(reportId, resolution) {
    const { agent: volunteer } = await signIn('volunteer');
    await volunteer.patch(`/api/reports/${reportId}/resolve`).send({ resolution }).expect(200);
  }

  const storedBooks = () =>
    getConnection().db.collection('books').find().sort({ _id: 1 }).toArray();

  it('lists a book lost by the borrower and a book a volunteer marked gone, each with its reason', async () => {
    const { book: lent } = await lostByBorrower('Havet imellem os');
    const { book: missing, reportId } = await reportedMissing('Natten har øjne');
    await resolve(reportId, 'lost');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(lostPath).expect(200);

    expect(body).toHaveLength(2);
    expect(body).toEqual(
      expect.arrayContaining([
        {
          id: lent._id.toString(),
          title: 'Havet imellem os',
          author: 'Alma Beck',
          shelf: { code: 'A02', genre: 'Romaner' },
          lostAt: expect.any(String),
          reason: 'lost_by_borrower',
        },
        {
          id: missing._id.toString(),
          title: 'Natten har øjne',
          author: 'Alma Beck',
          shelf: { code: 'A02', genre: 'Romaner' },
          lostAt: expect.any(String),
          reason: 'not_found',
        },
      ]),
    );
  });

  it('lists the newest loss first', async () => {
    await lostByBorrower('Først væk');
    await new Promise((done) => setTimeout(done, 20));
    await lostByBorrower('Sidst væk');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(lostPath).expect(200);

    expect(body.map(({ title }) => title)).toEqual(['Sidst væk', 'Først væk']);
  });

  it('does not list a book that was found again', async () => {
    const { reportId } = await reportedMissing('Fundet igen');
    await resolve(reportId, 'found');
    const { agent } = await signIn('admin');

    await agent.get(lostPath).expect(200, []);
  });

  it('does not list books that are not lost', async () => {
    for (const status of ['available', 'on_loan', 'needs_reshelving', 'reported_missing']) {
      await addBook(`Bog ${status}`, { status });
    }
    const { agent } = await signIn('admin');

    await agent.get(lostPath).expect(200, []);
  });

  it('lists a lost book without any report, with an unknown reason and date', async () => {
    const book = await addBook('Uden melding', { status: 'lost' });
    const { agent } = await signIn('admin');

    const { body } = await agent.get(lostPath).expect(200);

    expect(body).toEqual([
      {
        id: book._id.toString(),
        title: 'Uden melding',
        author: 'Alma Beck',
        shelf: { code: 'A02', genre: 'Romaner' },
        lostAt: null,
        reason: null,
      },
    ]);
  });

  it('returns an empty list when no book is lost', async () => {
    const { agent } = await signIn('admin');

    await agent.get(lostPath).expect(200, []);
  });

  it('does not reveal the borrower, the reporter or the notes', async () => {
    const { user } = await lostByBorrower('Havet imellem os');
    const { user: reporter, reportId } = await reportedMissing('Natten har øjne');
    await resolve(reportId, 'lost');
    const { agent } = await signIn('admin');

    const { text } = await agent.get(lostPath).expect(200);

    for (const secret of [user._id.toString(), reporter._id.toString(), user.email, 'Private']) {
      expect(text).not.toContain(secret);
    }
  });

  it('changes nothing in the database', async () => {
    await lostByBorrower('Havet imellem os');
    const before = await storedBooks();
    const { agent } = await signIn('admin');

    await agent.get(lostPath).expect(200);

    expect(await storedBooks()).toEqual(before);
  });

  it.each(['user', 'volunteer'])('returns 403 for a %s', async (role) => {
    await addBook('Uden melding', { status: 'lost' });
    const { agent } = await signIn(role);

    await agent.get(lostPath).expect(403, { error: 'Insufficient permissions' });
  });

  it('returns 401 without login', async () => {
    await request(app).get(lostPath).expect(401, { error: 'Authentication required' });
  });
});
