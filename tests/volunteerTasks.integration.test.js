import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const tasksPath = '/api/notifications?view=volunteer-tasks';

describe('volunteer tasks', () => {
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
      name,
      role,
      email: `${randomUUID()}@example.test`,
      passwordHash,
    });
  }

  async function signIn(role = 'user', name) {
    const user = await addUser(role, name);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return { agent, user };
  }

  function addBook(overrides = {}) {
    return createBook({
      title: 'Snapshot title',
      author: 'Alma Beck',
      coverUrl: 'https://example.test/cover.jpg',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'available',
      ...overrides,
    });
  }

  async function addNotice(overrides = {}) {
    const notice = {
      _id: new Types.ObjectId(),
      audience: 'volunteer',
      type: 'not_on_shelf',
      referenceType: 'report',
      referenceId: new Types.ObjectId(),
      book: { title: 'Historical title', shelf: { code: 'A02', genre: 'Romaner' } },
      createdAt: new Date('2026-01-02T09:00:00Z'),
      handledAt: null,
      ...overrides,
    };
    await collection('notifications').insertOne(notice);
    return notice;
  }

  async function storedState() {
    const state = {};
    for (const name of ['books', 'reports', 'notifications', 'loans']) {
      state[name] = await collection(name).find().sort({ _id: 1 }).toArray();
    }
    return state;
  }

  function taskDto(notice, { author = null, coverUrl = null } = {}) {
    return {
      id: notice._id.toString(),
      audience: notice.audience,
      type: notice.type,
      referenceType: notice.referenceType,
      referenceId: notice.referenceId.toString(),
      book: {
        title: notice.book.title,
        author,
        coverUrl,
        shelf: notice.book.shelf,
      },
      createdAt: notice.createdAt.toISOString(),
      handledAt: notice.handledAt?.toISOString() ?? null,
    };
  }

  function expectPrivate(response, members) {
    for (const member of members) {
      for (const secret of [member._id.toString(), member.name, member.email]) {
        expect(response.text).not.toContain(secret);
      }
    }
    expect(response.text).not.toMatch(/reportedBy|returnedBy|borrower|passwordHash/);
  }

  it.each(['volunteer', 'admin'])('serves a private HTML page to a %s', async (role) => {
    const { agent } = await signIn(role);
    const before = await storedState();

    const response = await agent.get('/frivillig').expect(200);

    expect(response.type).toBe('text/html');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).toMatch(/frivillig/i);
    expect(await storedState()).toEqual(before);
  });

  it('returns 401 for both page and task API without login', async () => {
    const before = await storedState();

    await request(app).get('/frivillig').expect(401);
    await request(app).get(tasksPath).expect(401);

    expect(await storedState()).toEqual(before);
  });

  it('returns 403 for both page and task API to a regular member', async () => {
    const { agent } = await signIn();
    await addNotice();
    const before = await storedState();

    await agent.get('/frivillig').expect(403);
    await agent.get(tasksPath).expect(403);

    expect(await storedState()).toEqual(before);
  });

  it('keeps the HTML file unavailable through the public static URL', async () => {
    const { agent } = await signIn('admin');

    await request(app).get('/frivillig.html').expect(404);
    await agent.get('/frivillig.html').expect(404);
  });

  // ASSUMPTION: the task view shows volunteer-targeted notifications for both staff roles.
  it.each(['volunteer', 'admin'])(
    'lists real missing-book tasks for a %s using linked metadata and the original snapshot',
    async (role) => {
      const { agent: reporterAgent, user: reporter } = await signIn('user', 'Private Reporter');
      await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
      const shelf = await findByCode('A02');
      const book = await addBook({ shelfId: shelf._id });
      const reportResponse = await reporterAgent
        .post(`/api/books/${book._id}/reports`)
        .send({ type: 'not_on_shelf' })
        .expect(201);
      const notice = await collection('notifications').findOne({
        referenceId: new Types.ObjectId(reportResponse.body.id),
      });
      expect(notice).not.toBeNull();
      await collection('notifications').updateOne(
        { _id: notice._id },
        {
          $set: {
            reportedBy: reporter._id,
            reporter: { name: reporter.name, email: reporter.email },
          },
        },
      );
      const current = {
        title: 'Renamed current title',
        author: 'Current Author',
        coverUrl: 'https://example.test/current-cover.jpg',
        shelfId: null,
      };
      await collection('books').updateOne({ _id: book._id }, { $set: current });
      await addNotice({ audience: 'admin', type: 'new_donation', referenceType: 'donation' });
      const { agent } = await signIn(role);
      const before = await storedState();

      const response = await agent.get(`${tasksPath}&status=open`).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual([taskDto(notice, current)]);
      expect(response.body[0].book.title).toBe('Snapshot title');
      expect(response.body[0].book.shelf).toEqual({ code: 'A02', genre: 'Romaner' });
      expectPrivate(response, [reporter]);
      expect(await storedState()).toEqual(before);
    },
  );

  it('enriches a historical report notification without changing its stored snapshot', async () => {
    const reporter = await addUser('user', 'Historical Reporter');
    const book = await addBook();
    const reportId = new Types.ObjectId();
    await collection('reports').insertOne({
      _id: reportId,
      bookId: book._id,
      userId: reporter._id,
      type: 'not_on_shelf',
      createdAt: new Date('2025-01-01T10:00:00Z'),
      closedAt: null,
      resolution: null,
    });
    const notice = await addNotice({ referenceId: reportId, reportedBy: reporter._id });
    const { agent } = await signIn('volunteer');
    const before = await storedState();

    const response = await agent.get(tasksPath).expect(200);

    expect(response.body).toEqual([taskDto(notice, book)]);
    expectPrivate(response, [reporter]);
    expect(await storedState()).toEqual(before);
  });

  it('lists book-reference reshelving tasks without exposing the actual returner', async () => {
    const returner = await addUser('user', 'Private Returner');
    const book = await addBook({ status: 'needs_reshelving' });
    await createLoan({
      book: book._id,
      borrower: returner._id,
      active: false,
      returnedAt: new Date(),
    });
    const notice = await addNotice({
      type: 'needs_reshelving',
      referenceType: 'book',
      referenceId: book._id,
      returnedBy: returner._id,
      book: { title: 'Returned title snapshot', shelf: null, returnedBy: returner._id },
    });
    const { agent } = await signIn('volunteer');
    const before = await storedState();

    const response = await agent.get(tasksPath).expect(200);

    expect(response.body).toEqual([taskDto(notice, book)]);
    expectPrivate(response, [returner]);
    expect(await storedState()).toEqual(before);
  });

  it.each(['book', 'report'])(
    'returns null author and cover for a missing %s reference while preserving the snapshot',
    async (referenceType) => {
      const notice = await addNotice({ referenceType });
      const { agent } = await signIn('volunteer');
      const before = await storedState();

      const response = await agent.get(tasksPath).expect(200);

      expect(response.body).toEqual([taskDto(notice)]);
      expect(await storedState()).toEqual(before);
    },
  );

  it.each(['volunteer', 'admin'])(
    'lists only handled volunteer tasks when the role is %s',
    async (role) => {
      const book = await addBook({ status: 'needs_reshelving' });
      const handled = await addNotice({
        type: 'needs_reshelving',
        referenceType: 'book',
        referenceId: book._id,
        handledAt: new Date('2026-01-02T10:00:00Z'),
      });
      await addNotice();
      await addNotice({ audience: 'admin', handledAt: handled.handledAt });
      const { agent } = await signIn(role);
      const before = await storedState();

      const response = await agent.get(`${tasksPath}&status=handled`).expect(200);

      expect(response.body).toEqual([taskDto(handled, book)]);
      expect(await storedState()).toEqual(before);
    },
  );

  it('returns an empty task list when there are no volunteer notifications', async () => {
    const { agent } = await signIn('admin');
    await addNotice({ audience: 'admin', type: 'new_donation', referenceType: 'donation' });
    const before = await storedState();

    await agent.get(tasksPath).expect(200, []);

    expect(await storedState()).toEqual(before);
  });

  it.each([
    'view=unknown',
    'view=volunteer-tasks&view=volunteer-tasks',
    'view=volunteer-tasks&status=unknown',
    'view=volunteer-tasks&status=open&status=handled',
  ])('returns 400 for invalid task query %s without changing data', async (query) => {
    const { agent } = await signIn('volunteer');
    await addNotice();
    const before = await storedState();

    const response = await agent.get(`/api/notifications?${query}`).expect(400);

    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await storedState()).toEqual(before);
  });

  it('preserves the default admin API response and its donation audience', async () => {
    const task = await addNotice();
    const donation = await addNotice({
      audience: 'admin',
      type: 'new_donation',
      referenceType: 'donation',
      book: { title: 'Donation snapshot', shelf: null },
    });
    const { agent } = await signIn('admin');
    const before = await storedState();

    const response = await agent.get('/api/notifications?status=open').expect(200);

    expect(response.body).toHaveLength(2);
    for (const notice of [task, donation]) {
      const expected = taskDto(notice);
      delete expected.book.author;
      delete expected.book.coverUrl;
      expect(response.body).toContainEqual(expected);
    }
    expect(await storedState()).toEqual(before);
  });
});
