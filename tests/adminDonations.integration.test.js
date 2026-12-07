import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createDonation } from '../src/repositories/donationRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const path = '/api/admin/donations';
const book = {
  title: 'Brev til en ø',
  author: 'Iben Vang',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
};

describe('admin donation reads', () => {
  const connection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({ connection: connection(), sessionSecret: randomBytes(32).toString('hex') });
    passwordHash = await hashPassword(password);
  });

  function addUser(role) {
    return createUser({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
      name: 'Alma Holm',
    });
  }

  async function signIn(role = 'admin') {
    const user = await addUser(role);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return agent;
  }

  function addDonation(donor, fields = {}) {
    return createDonation({ ...book, donor, ...fields });
  }

  it('updates only the title and returns the saved admin details', async () => {
    const admin = await signIn();
    const donor = await addUser('user');
    const donation = await addDonation(donor._id, { coverUrl: 'https://example.test/cover.jpg' });
    const url = `${path}/${donation._id}`;
    const { body: before } = await admin.get(url).expect(200);
    const { body } = await admin
      .patch(url)
      .send({ title: '  Rettet titel  ' })
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(body).toEqual({ ...before, title: 'Rettet titel' });
    expect(await connection().db.collection('donations').findOne({ _id: donation._id })).toEqual({
      ...donation,
      title: 'Rettet titel',
    });
  });

  it('updates or clears the cover and copies the corrected data at approval', async () => {
    const admin = await signIn();
    const donor = await addUser('user');
    const donation = await addDonation(donor._id);
    const url = `${path}/${donation._id}`;
    const { insertedId: shelfId } = await connection()
      .db.collection('shelves')
      .insertOne({ code: 'A01', genre: 'Romaner' });
    const coverUrl = 'https://example.test/ny.jpg';
    await admin.patch(url).send({ coverUrl }).expect(200);
    const { body: cleared } = await admin.patch(url).send({ coverUrl: null }).expect(200);
    expect(cleared.coverUrl).toBeNull();
    const { body: updated } = await admin
      .patch(url)
      .send({ title: 'Rettet titel', coverUrl })
      .expect(200);
    expect(updated.coverUrl).toBe(coverUrl);
    const { body: approved } = await admin.patch(`${url}/approve`).send({ shelfId }).expect(200);
    expect(
      await connection()
        .db.collection('books')
        .findOne({ _id: new Types.ObjectId(approved.bookId) }),
    ).toMatchObject({ title: 'Rettet titel', coverUrl });
  });

  it.each([
    {},
    { title: '' },
    { genre: 'Ukendt' },
    { publicationYear: '2023' },
    { coverUrl: 'ftp://example.test/cover.jpg' },
    { title: 'Rettet titel', status: 'approved' },
    { donor: 'invalid' },
  ])('rejects invalid changes %j without writing', async (changes) => {
    const admin = await signIn();
    const donor = await addUser('user');
    const donation = await addDonation(donor._id);
    const { body } = await admin.patch(`${path}/${donation._id}`).send(changes).expect(400);
    expect(body.error).toEqual(expect.any(String));
    expect(await connection().db.collection('donations').findOne({ _id: donation._id })).toEqual(
      donation,
    );
  });

  it.each(['approved', 'rejected'])('rejects changes to a %s donation', async (status) => {
    const admin = await signIn();
    const donor = await addUser('user');
    const donation = await addDonation(donor._id, { status });
    await admin
      .patch(`${path}/${donation._id}`)
      .send({ title: 'Rettet titel' })
      .expect(409, { error: 'Donation already processed' });
    expect(await connection().db.collection('donations').findOne({ _id: donation._id })).toEqual(
      donation,
    );
  });

  it('validates the donation id and returns 404 for an unknown donation', async () => {
    const admin = await signIn();
    await admin.patch(`${path}/invalid`).send({ title: 'Rettet titel' }).expect(400);
    await admin
      .patch(`${path}/${new Types.ObjectId()}`)
      .send({ title: 'Rettet titel' })
      .expect(404);
  });

  it('requires an admin session to edit a donation', async () => {
    const donor = await addUser('user');
    const donation = await addDonation(donor._id);
    const url = `${path}/${donation._id}`;
    await request(app).patch(url).send({ title: 'Rettet titel' }).expect(401);
    for (const role of ['user', 'volunteer']) {
      const agent = await signIn(role);
      await agent.patch(url).send({ title: 'Rettet titel' }).expect(403);
    }
    expect(await connection().db.collection('donations').findOne({ _id: donation._id })).toEqual(
      donation,
    );
  });

  it('lists only pending donations newest first without donor information', async () => {
    const admin = await signIn();
    const donor = await addUser('user');
    const earlier = await addDonation(donor._id, { createdAt: new Date('2026-11-15') });
    const later = await addDonation(donor._id, { createdAt: new Date('2026-11-17') });
    await addDonation(donor._id, { status: 'approved' });
    await addDonation(donor._id, { status: 'rejected' });
    const donations = connection().db.collection('donations');
    const before = await donations.find().sort({ _id: 1 }).toArray();

    const result = await admin.get(path).expect(200).expect('Cache-Control', 'no-store');

    expect(result.body).toEqual(
      [later, earlier].map((donation) => ({
        id: donation._id.toString(),
        title: book.title,
        author: book.author,
        status: 'pending',
        createdAt: donation.createdAt.toISOString(),
      })),
    );
    expect(await donations.find().sort({ _id: 1 }).toArray()).toEqual(before);
  });

  it('returns an empty array when all donations have been processed', async () => {
    const admin = await signIn();
    const donor = await addUser('user');
    await addDonation(donor._id, { status: 'approved' });
    await addDonation(donor._id, { status: 'rejected' });
    await admin.get(path).expect(200, []);
  });

  it.each(['pending', 'approved', 'rejected'])(
    'returns the book data and donor name for a %s donation',
    async (status) => {
      const admin = await signIn();
      const donor = await addUser('user');
      const details = {
        publicationYear: 2023,
        description: 'En brevroman.',
        coverUrl: 'https://example.test/cover.jpg',
      };
      const donation = await addDonation(donor._id, { ...details, status });
      const donations = connection().db.collection('donations');
      const before = await donations.findOne({ _id: donation._id });

      const result = await admin
        .get(`${path}/${donation._id}`)
        .expect(200)
        .expect('Cache-Control', 'no-store');

      expect(result.body).toEqual({
        ...book,
        ...details,
        id: donation._id.toString(),
        status,
        createdAt: donation.createdAt.toISOString(),
        donor: { name: donor.name },
      });
      expect(await donations.findOne({ _id: donation._id })).toEqual(before);
    },
  );

  it('keeps details available when the donor record is missing', async () => {
    const admin = await signIn();
    const donation = await addDonation(new Types.ObjectId());
    const { body } = await admin.get(`${path}/${donation._id}`).expect(200);
    expect(body).toMatchObject({
      donor: null,
      publicationYear: null,
      description: null,
      coverUrl: null,
    });
  });

  it('returns 400 for an invalid id and 404 for an unknown id', async () => {
    const admin = await signIn();
    await admin.get(`${path}/invalid`).expect(400, { error: 'Invalid donation id' });
    await admin.get(`${path}/${new Types.ObjectId()}`).expect(404, { error: 'Donation not found' });
  });

  it('requires a session on both routes', async () => {
    const donor = await addUser('user');
    const donation = await addDonation(donor._id);
    for (const url of [path, `${path}/${donation._id}`]) {
      await request(app).get(url).expect(401, { error: 'Authentication required' });
    }
  });

  it.each(['user', 'volunteer'])('forbids a %s from reading either route', async (role) => {
    const agent = await signIn(role);
    const donor = await addUser('user');
    const donation = await addDonation(donor._id);
    for (const url of [path, `${path}/${donation._id}`]) {
      await agent.get(url).expect(403, { error: 'Insufficient permissions' });
    }
  });
});
