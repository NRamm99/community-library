import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const reportsPath = '/api/admin/reports';
const usersPath = '/api/admin/users';
const incidentFields = ['book', 'createdAt', 'id', 'member', 'note', 'type'];

describe('incidents per member for admins', () => {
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

  async function signIn(role = 'user', name = 'Test Member') {
    const user = await createUser({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
      name,
    });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return { agent, user };
  }

  async function addBook(title) {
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
    });
  }

  // The member borrows and reports through the real endpoints, so the report exists as in use.
  async function incident(member, type, title, note = null) {
    const book = await addBook(title);
    const { body: loan } = await member.agent.post(`/api/books/${book._id}/loans`).expect(201);
    await member.agent
      .post(`/api/loans/${loan.id}/reports`)
      .send({ type, ...(note && { note }) })
      .expect(201);
    return book;
  }

  const storedReports = () =>
    getConnection().db.collection('reports').find().sort({ _id: 1 }).toArray();

  it('lists the incidents of all members with member, book, type, date and note', async () => {
    const maja = await signIn('user', 'Maja Lund');
    const book = await incident(maja, 'damaged_by_borrower', 'Stille vand', 'Kaffe på siderne');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(reportsPath).expect(200);

    expect(body).toEqual([
      {
        id: expect.any(String),
        type: 'damaged_by_borrower',
        createdAt: expect.any(String),
        note: 'Kaffe på siderne',
        member: { id: maja.user._id.toString(), name: 'Maja Lund' },
        book: { id: book._id.toString(), title: 'Stille vand', author: 'Alma Beck' },
      },
    ]);
  });

  it('lists the newest incident first', async () => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'worn_out', 'Først');
    await new Promise((done) => setTimeout(done, 20));
    await incident(maja, 'lost_by_borrower', 'Sidst');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(reportsPath).expect(200);

    expect(body.map(({ book }) => book.title)).toEqual(['Sidst', 'Først']);
  });

  it('shows all four incident types and no missing-book reports', async () => {
    const maja = await signIn('user', 'Maja Lund');
    for (const type of ['lost_by_borrower', 'damaged_by_borrower', 'damaged_at_loan', 'worn_out']) {
      await incident(maja, type, `Bog ${type}`);
    }
    const reader = await signIn('user');
    const missing = await addBook('Ikke på hylden');
    await reader.agent
      .post(`/api/books/${missing._id}/reports`)
      .send({ type: 'not_on_shelf' })
      .expect(201);
    const { agent } = await signIn('admin');

    const { body } = await agent.get(reportsPath).expect(200);

    expect(body.map(({ type }) => type).sort()).toEqual([
      'damaged_at_loan',
      'damaged_by_borrower',
      'lost_by_borrower',
      'worn_out',
    ]);
  });

  it('filters the incidents on one type', async () => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'worn_out', 'Slidt bog');
    await incident(maja, 'lost_by_borrower', 'Mistet bog');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(`${reportsPath}?type=worn_out`).expect(200);

    expect(body.map(({ book }) => book.title)).toEqual(['Slidt bog']);
  });

  it('returns an empty list when there are no incidents', async () => {
    const { agent } = await signIn('admin');

    await agent.get(reportsPath).expect(200, []);
  });

  it.each([['not_on_shelf'], ['stolen'], [''], ['worn_out&type=worn_out']])(
    'returns 400 for the type "%s"',
    async (type) => {
      const { agent } = await signIn('admin');

      await agent.get(`${reportsPath}?type=${type}`).expect(400);
    },
  );

  // Express reads type[$ne] as a plain parameter named "type[$ne]", so it is never used as a filter.
  it('ignores a type given as an object instead of using it as a query', async () => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'worn_out', 'Slidt bog');
    await incident(maja, 'lost_by_borrower', 'Mistet bog');
    const { agent } = await signIn('admin');

    const { body } = await agent.get(`${reportsPath}?type[$ne]=worn_out`).expect(200);

    expect(body).toHaveLength(2);
  });

  it('exposes no e-mail, password hash or other private field', async () => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'lost_by_borrower', 'Havet imellem os');
    const { agent } = await signIn('admin');

    const { body, text } = await agent.get(reportsPath).expect(200);

    for (const item of body) expect(Object.keys(item).sort()).toEqual(incidentFields);
    expect(text).not.toContain(maja.user.email);
    expect(text).not.toContain(passwordHash);
  });

  it('does not change any report', async () => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'worn_out', 'Slidt bog');
    const { agent } = await signIn('admin');
    const before = await storedReports();

    await agent.get(reportsPath).expect(200);

    expect(await storedReports()).toEqual(before);
  });

  it('returns 401 without a session', async () => {
    await request(app).get(reportsPath).expect(401, { error: 'Authentication required' });
  });

  it.each(['user', 'volunteer'])('returns 403 without any incident for a %s', async (role) => {
    const maja = await signIn('user', 'Maja Lund');
    await incident(maja, 'worn_out', 'Slidt bog');
    const { agent } = await signIn(role);

    await agent.get(reportsPath).expect(403, { error: 'Insufficient permissions' });
  });

  describe('GET /api/admin/users/:userId/reports', () => {
    it('lists only the incidents of that member', async () => {
      const maja = await signIn('user', 'Maja Lund');
      const bo = await signIn('user', 'Bo Holm');
      await incident(maja, 'worn_out', 'Majas bog');
      await incident(bo, 'worn_out', 'Bos bog');
      const { agent } = await signIn('admin');

      const { body } = await agent.get(`${usersPath}/${maja.user._id}/reports`).expect(200);

      expect(body.map(({ book }) => book.title)).toEqual(['Majas bog']);
      expect(body[0].member).toEqual({ id: maja.user._id.toString(), name: 'Maja Lund' });
    });

    it('filters the incidents of that member on one type', async () => {
      const maja = await signIn('user', 'Maja Lund');
      await incident(maja, 'worn_out', 'Slidt bog');
      await incident(maja, 'lost_by_borrower', 'Mistet bog');
      const { agent } = await signIn('admin');

      const { body } = await agent
        .get(`${usersPath}/${maja.user._id}/reports?type=lost_by_borrower`)
        .expect(200);

      expect(body.map(({ book }) => book.title)).toEqual(['Mistet bog']);
    });

    it('returns an empty list for a member without incidents', async () => {
      const maja = await signIn('user', 'Maja Lund');
      const { agent } = await signIn('admin');

      await agent.get(`${usersPath}/${maja.user._id}/reports`).expect(200, []);
    });

    it('returns 400 for an invalid member id', async () => {
      const { agent } = await signIn('admin');

      await agent.get(`${usersPath}/not-an-id/reports`).expect(400);
    });

    it('returns 400 for an unknown type', async () => {
      const maja = await signIn('user', 'Maja Lund');
      const { agent } = await signIn('admin');

      await agent.get(`${usersPath}/${maja.user._id}/reports?type=stolen`).expect(400);
    });

    it('returns 404 for a member that does not exist', async () => {
      const { agent } = await signIn('admin');

      await agent
        .get(`${usersPath}/${'a'.repeat(24)}/reports`)
        .expect(404, { error: 'Member not found' });
    });

    it('returns 401 without a session', async () => {
      await request(app)
        .get(`${usersPath}/${'a'.repeat(24)}/reports`)
        .expect(401);
    });

    it.each(['user', 'volunteer'])('returns 403 for a %s', async (role) => {
      const maja = await signIn('user', 'Maja Lund');
      const { agent } = await signIn(role);

      await agent.get(`${usersPath}/${maja.user._id}/reports`).expect(403);
    });
  });

  describe('incidentCount on GET /api/admin/users', () => {
    it('counts lost and damaged-by-borrower incidents per member', async () => {
      const maja = await signIn('user', 'Maja Lund');
      await incident(maja, 'lost_by_borrower', 'Mistet bog');
      await incident(maja, 'damaged_by_borrower', 'Ødelagt bog');
      const { agent } = await signIn('admin');

      const { body } = await agent.get(usersPath).expect(200);

      expect(body.find(({ id }) => id === maja.user._id.toString()).incidentCount).toBe(2);
    });

    it('does not count damaged-at-loan or worn-out reports', async () => {
      const maja = await signIn('user', 'Maja Lund');
      await incident(maja, 'damaged_at_loan', 'Ødelagt ved udlån');
      await incident(maja, 'worn_out', 'Slidt bog');
      const { agent } = await signIn('admin');

      const { body } = await agent.get(usersPath).expect(200);

      expect(body.find(({ id }) => id === maja.user._id.toString()).incidentCount).toBe(0);
    });

    it('counts per member and gives 0 to members without incidents', async () => {
      const maja = await signIn('user', 'Maja Lund');
      const bo = await signIn('user', 'Bo Holm');
      await incident(maja, 'lost_by_borrower', 'Mistet bog');
      const { agent, user: admin } = await signIn('admin', 'Zed Admin');

      const { body } = await agent.get(usersPath).expect(200);

      const counts = Object.fromEntries(body.map(({ id, incidentCount }) => [id, incidentCount]));
      expect(counts).toEqual({
        [maja.user._id.toString()]: 1,
        [bo.user._id.toString()]: 0,
        [admin._id.toString()]: 0,
      });
    });
  });
});
