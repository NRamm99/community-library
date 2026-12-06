import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Notification } from '../src/models/notification.js';
import { create as createDonation } from '../src/repositories/donationRepository.js';
import { findByCode, seedShelves } from '../src/repositories/shelfRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { notifyDonation } from '../src/services/notificationService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const shelvesPath = '/api/shelves';
const approvalPath = (donationId) => `/api/admin/donations/${donationId}/approve`;

describe('admin donation approval', () => {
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

  afterEach(() => vi.restoreAllMocks());

  function collection(name) {
    return getConnection().db.collection(name);
  }

  async function signIn(role = 'admin') {
    const user = await createUser({
      name: 'Test Member',
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
    });
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: user.email, password })
      .expect(200);
    const cookie = login.headers['set-cookie'].map((value) => value.split(';')[0]).join('; ');
    return { agent, user, cookie };
  }

  async function addShelf() {
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    return findByCode('A02');
  }

  async function addDonation(donor, overrides = {}) {
    const donation = await createDonation({
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: 2023,
      description: 'En roman om at vende hjem.',
      coverUrl: 'https://example.test/cover.jpg',
      donor,
      ...overrides,
    });
    await notifyDonation({ id: donation._id.toString(), title: donation.title });
    return donation;
  }

  async function storedState() {
    const [donations, books, notifications] = await Promise.all(
      ['donations', 'books', 'notifications'].map((name) =>
        collection(name).find().sort({ _id: 1 }).toArray(),
      ),
    );
    return { donations, books, notifications };
  }

  // ASSUMPTION: shelf selection is admin-only and exposes only id, code and genre.
  it('lists only public shelf fields sorted by shelf code without changing stored shelves', async () => {
    const { agent } = await signIn();
    await seedShelves([
      { code: 'C03', genre: 'Natur' },
      { code: 'A01', genre: 'Billedbøger' },
      { code: 'B02', genre: 'Krimi' },
    ]);
    const shelves = await collection('shelves').find().sort({ code: 1 }).toArray();

    const response = await agent.get(shelvesPath).expect(200);

    expect(response.headers['cache-control']).toMatch(/no-store/);
    expect(response.body).toEqual(
      shelves.map(({ _id, code, genre }) => ({ id: _id.toString(), code, genre })),
    );
    expect(await collection('shelves').find().sort({ code: 1 }).toArray()).toEqual(shelves);
  });

  it('returns an empty shelf list when no shelves exist', async () => {
    const { agent } = await signIn();

    const response = await agent.get(shelvesPath).expect(200, []);

    expect(response.headers['cache-control']).toMatch(/no-store/);
    expect(await collection('shelves').countDocuments()).toBe(0);
  });

  it('approves a pending donation and copies its book details onto the chosen shelf', async () => {
    const { agent: admin } = await signIn();
    const { agent: member, user: donor } = await signIn('user');
    const shelf = await addShelf();
    const donation = await addDonation(donor._id);
    const unrelated = await addDonation(donor._id, { title: 'Another pending donation' });

    const response = await admin
      .patch(approvalPath(donation._id))
      .send({ shelfId: shelf._id.toString() })
      .expect(200);

    expect(response.headers['cache-control']).toMatch(/no-store/);
    // ASSUMPTION: approval returns the donation id, final status and linked book id.
    expect(response.body).toEqual({
      id: donation._id.toString(),
      status: 'approved',
      bookId: expect.any(String),
    });
    const stored = await storedState();
    expect(stored.books).toHaveLength(1);
    const [book] = stored.books;
    expect(book._id.toString()).toBe(response.body.bookId);
    expect(book._id).not.toEqual(donation._id);
    expect(book).toMatchObject({
      title: donation.title,
      author: donation.author,
      genre: donation.genre,
      type: donation.type,
      ageGroup: donation.ageGroup,
      publicationYear: donation.publicationYear,
      description: donation.description,
      coverUrl: donation.coverUrl,
      shelfId: shelf._id,
      status: 'available',
    });
    expect(book).not.toHaveProperty('donor');
    expect(stored.donations.find(({ _id }) => _id.equals(donation._id))).toEqual({
      ...donation,
      status: 'approved',
    });
    expect(stored.donations.find(({ _id }) => _id.equals(unrelated._id))).toEqual(unrelated);
    expect(
      stored.notifications.find(({ referenceId }) => referenceId.equals(donation._id)).handledAt,
    ).toBeInstanceOf(Date);
    expect(
      stored.notifications.find(({ referenceId }) => referenceId.equals(unrelated._id)).handledAt,
    ).toBeNull();

    const catalog = await member.get('/api/books').expect(200);
    expect(catalog.body).toContainEqual({
      id: book._id.toString(),
      title: donation.title,
      author: donation.author,
      coverUrl: donation.coverUrl,
      status: 'available',
      shelf: { code: shelf.code, genre: shelf.genre },
    });
    expect(catalog.text).not.toContain(donor._id.toString());
    const details = await member.get(`/api/books/${book._id}`).expect(200);
    expect(details.body).toMatchObject({
      id: book._id.toString(),
      publicationYear: donation.publicationYear,
      description: donation.description,
      status: 'available',
      shelf: { code: shelf.code, genre: shelf.genre },
    });
    expect(details.text).not.toContain(donor._id.toString());
    const pending = await admin.get('/api/admin/donations').expect(200);
    expect(pending.body.map(({ id }) => id)).toEqual([unrelated._id.toString()]);
  });

  it('approves an existing donation whose optional publication year is null', async () => {
    const { agent, user } = await signIn();
    const shelf = await addShelf();
    const donation = await addDonation(user._id, {
      publicationYear: null,
      description: null,
      coverUrl: null,
    });

    const { body } = await agent
      .patch(approvalPath(donation._id))
      .send({ shelfId: shelf._id.toString() })
      .expect(200);

    const [book] = (await storedState()).books;
    expect(book._id.toString()).toBe(body.bookId);
    expect(book.publicationYear ?? null).toBeNull();
    const details = await agent.get(`/api/books/${body.bookId}`).expect(200);
    expect(details.body).toMatchObject({
      publicationYear: null,
      description: null,
      coverUrl: null,
      status: 'available',
    });
  });

  it('requires login for both endpoints and changes no donation, book or notification', async () => {
    const { user } = await signIn();
    const shelf = await addShelf();
    const donation = await addDonation(user._id);
    const before = await storedState();

    await request(app).get(shelvesPath).expect(401, { error: 'Authentication required' });
    await request(app)
      .patch(approvalPath(donation._id))
      .send({ shelfId: shelf._id.toString() })
      .expect(401, { error: 'Authentication required' });

    expect(await storedState()).toEqual(before);
  });

  it.each(['user', 'volunteer'])(
    'returns 403 for both endpoints as a %s and changes nothing',
    async (role) => {
      const { agent, user } = await signIn(role);
      const shelf = await addShelf();
      const donation = await addDonation(user._id);
      const before = await storedState();

      await agent.get(shelvesPath).expect(403, { error: 'Insufficient permissions' });
      await agent
        .patch(approvalPath(donation._id))
        .send({ shelfId: shelf._id.toString() })
        .expect(403, { error: 'Insufficient permissions' });

      expect(await storedState()).toEqual(before);
    },
  );

  it.each([
    ['missing shelf', {}],
    ['null shelf', { shelfId: null }],
    ['blank shelf', { shelfId: '' }],
    ['numeric shelf', { shelfId: 123 }],
    ['object shelf', { shelfId: { $ne: null } }],
    ['array shelf', { shelfId: ['65f0c0ffee0000000000abcd'] }],
    ['malformed shelf', { shelfId: 'not-an-id' }],
    ['unknown shelf', { shelfId: '65f0c0ffee0000000000abcd' }],
    ['array body', [{ shelfId: '65f0c0ffee0000000000abcd' }]],
  ])('returns 400 for %s and changes nothing', async (_label, input) => {
    const { agent, user } = await signIn();
    await addShelf();
    const donation = await addDonation(user._id);
    const before = await storedState();

    const response = await agent.patch(approvalPath(donation._id)).send(input).expect(400);

    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await storedState()).toEqual(before);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for malformed donation id %s and changes nothing',
    async (donationId) => {
      const { agent, user } = await signIn();
      const shelf = await addShelf();
      await addDonation(user._id);
      const before = await storedState();

      const response = await agent
        .patch(approvalPath(donationId))
        .send({ shelfId: shelf._id.toString() })
        .expect(400);

      expect(response.body).toEqual({ error: expect.any(String) });
      expect(await storedState()).toEqual(before);
    },
  );

  it('returns 404 for a valid unknown donation id and changes nothing', async () => {
    const { agent, user } = await signIn();
    const shelf = await addShelf();
    await addDonation(user._id);
    const before = await storedState();

    const response = await agent
      .patch(approvalPath(new Types.ObjectId()))
      .send({ shelfId: shelf._id.toString() })
      .expect(404);

    expect(response.body).toEqual({ error: 'Donation not found' });
    expect(await storedState()).toEqual(before);
  });

  it.each(['approved', 'rejected'])(
    'returns 409 for a donation that is already %s and creates no book',
    async (status) => {
      const { agent, user } = await signIn();
      const shelf = await addShelf();
      const donation = await addDonation(user._id, { status });
      const before = await storedState();

      const response = await agent
        .patch(approvalPath(donation._id))
        .send({ shelfId: shelf._id.toString() })
        .expect(409);

      expect(response.body).toEqual({ error: expect.any(String) });
      expect(await storedState()).toEqual(before);
    },
  );

  it('approves only once when two admins approve the same donation concurrently', async () => {
    const first = await signIn();
    const second = await signIn();
    const shelf = await addShelf();
    const donation = await addDonation(first.user._id);

    const responses = await Promise.all(
      [first.cookie, second.cookie].map((cookie) =>
        request(app)
          .patch(approvalPath(donation._id))
          .set('Cookie', cookie)
          .send({ shelfId: shelf._id.toString() }),
      ),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const accepted = responses.find(({ status }) => status === 200);
    const stored = await storedState();
    expect(stored.books).toHaveLength(1);
    expect(stored.books[0]._id.toString()).toBe(accepted.body.bookId);
    expect(stored.donations[0]).toMatchObject({
      status: 'approved',
    });
    expect(stored.notifications[0].handledAt).toBeInstanceOf(Date);
  });

  it('rolls back the staged book and approval when closing the notification fails', async () => {
    const { agent, user } = await signIn();
    const shelf = await addShelf();
    const donation = await addDonation(user._id);
    const before = await storedState();
    let staged;
    let usedTransaction = false;
    vi.spyOn(Notification.collection, 'updateMany').mockImplementationOnce(
      async (_filter, _update, options) => {
        const session = options?.session;
        usedTransaction = session?.inTransaction() === true;
        staged = {
          donation: await collection('donations').findOne({ _id: donation._id }, { session }),
          books: await collection('books').find({}, { session }).toArray(),
        };
        throw new Error('Forced notification failure');
      },
    );

    await agent
      .patch(approvalPath(donation._id))
      .send({ shelfId: shelf._id.toString() })
      .expect(500, { error: 'Internal server error' });

    expect(usedTransaction).toBe(true);
    expect(staged.books).toHaveLength(1);
    expect(staged.donation).toMatchObject({ status: 'approved' });
    expect(await storedState()).toEqual(before);
  });
});
