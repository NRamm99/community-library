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

const donationsPath = '/api/admin/donations';
const rejectPath = (donationId) => `${donationsPath}/${donationId}/reject`;

describe('admin donation rejection', () => {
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

  async function addDonation(donor, overrides = {}) {
    const donation = await createDonation({
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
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

  it('rejects a pending donation, closes its notification and creates no book', async () => {
    const { agent, user } = await signIn();
    const donation = await addDonation(user._id);

    const { body } = await agent.patch(rejectPath(donation._id)).expect(200);

    expect(body).toEqual({ id: donation._id.toString(), status: 'rejected' });
    const stored = await storedState();
    expect(stored.donations).toEqual([{ ...donation, status: 'rejected' }]);
    expect(stored.books).toEqual([]);
    expect(stored.notifications[0].handledAt).toBeInstanceOf(Date);
  });

  it('removes the donation from the pending list and only touches that donation', async () => {
    const { agent, user } = await signIn();
    const rejected = await addDonation(user._id, { title: 'Afvist bog' });
    const kept = await addDonation(user._id, { title: 'Beholdt bog' });

    await agent.patch(rejectPath(rejected._id)).expect(200);

    const { body } = await agent.get(donationsPath).expect(200);
    expect(body.map(({ id }) => id)).toEqual([kept._id.toString()]);
    expect(await collection('donations').findOne({ _id: kept._id })).toMatchObject({
      status: 'pending',
    });
  });

  it('cannot be approved or edited afterwards and still creates no book', async () => {
    const { agent, user } = await signIn();
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    const donation = await addDonation(user._id);
    await agent.patch(rejectPath(donation._id)).expect(200);
    const before = await storedState();

    await agent
      .patch(`${donationsPath}/${donation._id}/approve`)
      .send({ shelfId: shelf._id.toString() })
      .expect(409);
    await agent.patch(`${donationsPath}/${donation._id}`).send({ title: 'Ny titel' }).expect(409);

    expect(await storedState()).toEqual(before);
    expect(before.books).toEqual([]);
  });

  it.each(['approved', 'rejected'])(
    'returns 409 for a donation that is already %s and changes nothing',
    async (status) => {
      const { agent, user } = await signIn();
      const donation = await addDonation(user._id, { status });
      const before = await storedState();

      const { body } = await agent.patch(rejectPath(donation._id)).expect(409);

      expect(body).toEqual({ error: expect.any(String) });
      expect(await storedState()).toEqual(before);
    },
  );

  it('rejects only once when two admins reject the same donation concurrently', async () => {
    const first = await signIn();
    const second = await signIn();
    const donation = await addDonation(first.user._id);

    const responses = await Promise.all(
      [first.cookie, second.cookie].map((cookie) =>
        request(app).patch(rejectPath(donation._id)).set('Cookie', cookie),
      ),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await collection('donations').findOne({ _id: donation._id })).toMatchObject({
      status: 'rejected',
    });
  });

  it('returns 404 for an unknown donation and changes nothing', async () => {
    const { agent, user } = await signIn();
    await addDonation(user._id);
    const before = await storedState();

    await agent.patch(rejectPath(new Types.ObjectId())).expect(404);

    expect(await storedState()).toEqual(before);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for the malformed donation id %s and changes nothing',
    async (donationId) => {
      const { agent, user } = await signIn();
      await addDonation(user._id);
      const before = await storedState();

      await agent.patch(rejectPath(donationId)).expect(400);

      expect(await storedState()).toEqual(before);
    },
  );

  it('returns 401 without login and changes nothing', async () => {
    const { user } = await signIn();
    const donation = await addDonation(user._id);
    const before = await storedState();

    await request(app).patch(rejectPath(donation._id)).expect(401);

    expect(await storedState()).toEqual(before);
  });

  it.each(['user', 'volunteer'])('returns 403 for a %s and changes nothing', async (role) => {
    const { agent, user } = await signIn(role);
    const donation = await addDonation(user._id);
    const before = await storedState();

    await agent.patch(rejectPath(donation._id)).expect(403);

    expect(await storedState()).toEqual(before);
  });

  it('rolls back the rejection when closing the notification fails', async () => {
    const { agent, user } = await signIn();
    const donation = await addDonation(user._id);
    const before = await storedState();
    let staged;
    vi.spyOn(Notification.collection, 'updateMany').mockImplementationOnce(
      async (_filter, _update, options) => {
        staged = await collection('donations').findOne(
          { _id: donation._id },
          { session: options?.session },
        );
        throw new Error('Forced notification failure');
      },
    );

    await agent.patch(rejectPath(donation._id)).expect(500, { error: 'Internal server error' });

    expect(staged).toMatchObject({ status: 'rejected' });
    expect(await storedState()).toEqual(before);
  });
});
