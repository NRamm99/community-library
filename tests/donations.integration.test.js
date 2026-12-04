import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const donationsPath = '/api/donations';

function validDonation(overrides = {}) {
  return {
    title: 'Brev til en ø',
    author: 'Iben Vang',
    genre: 'Roman',
    type: 'fiction',
    ageGroup: 'Voksne',
    ...overrides,
  };
}

describe('POST /api/donations', () => {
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
    const user = await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return { agent, user };
  }

  function donations() {
    return getConnection().db.collection('donations');
  }

  it('creates a pending donation and returns 201 with it', async () => {
    const { agent, user } = await signIn();

    const response = await agent
      .post(donationsPath)
      .send(
        validDonation({
          publicationYear: 2023,
          description: 'En roman om at vende hjem.',
          coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
        }),
      )
      .expect(201);

    expect(response.body).toEqual({
      id: expect.any(String),
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: 2023,
      description: 'En roman om at vende hjem.',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
      status: 'pending',
      createdAt: expect.any(String),
    });
    const stored = await donations().find().toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0]._id.toString()).toBe(response.body.id);
    expect(stored[0].donor).toEqual(user._id);
    expect(stored[0].status).toBe('pending');
    expect(stored[0].createdAt.toISOString()).toBe(response.body.createdAt);
  });

  it('stores trimmed text and null for optional fields that are left out', async () => {
    const { agent } = await signIn();

    const response = await agent
      .post(donationsPath)
      .send(validDonation({ title: '  Brev til en ø  ', description: '   ' }))
      .expect(201);

    expect(response.body).toMatchObject({
      title: 'Brev til en ø',
      publicationYear: null,
      description: null,
      coverUrl: null,
    });
    const stored = await donations().findOne();
    expect(stored.title).toBe('Brev til en ø');
    expect(stored.description).toBeNull();
  });

  it('keeps a donation pending even when the request asks for another status', async () => {
    const { agent } = await signIn();

    const response = await agent
      .post(donationsPath)
      .send(validDonation({ status: 'approved' }))
      .expect(201);

    expect(response.body.status).toBe('pending');
    expect((await donations().findOne()).status).toBe('pending');
  });

  it.each(['title', 'author', 'genre', 'type', 'ageGroup'])(
    'returns 400 and saves nothing when %s is missing',
    async (field) => {
      const { agent } = await signIn();

      const response = await agent
        .post(donationsPath)
        .send(validDonation({ [field]: undefined }))
        .expect(400);

      expect(response.body).toEqual({ error: `Missing required fields: ${field}` });
      expect(await donations().countDocuments()).toBe(0);
    },
  );

  it('names every missing required field in one message', async () => {
    const { agent } = await signIn();

    await agent
      .post(donationsPath)
      .send({ title: ' ', genre: 'Roman' })
      .expect(400, { error: 'Missing required fields: title, author, type, ageGroup' });

    expect(await donations().countDocuments()).toBe(0);
  });

  // ASSUMPTION: Title and author may have 200 characters, the description 2000 and the cover
  // URL 500. The issue gives no limits, so these are chosen to be easy to change.
  it.each([
    ['an unknown genre', { genre: 'Fantasy' }, 'Unknown genre'],
    ['an unknown age group', { ageGroup: 'Teenagere' }, 'Unknown ageGroup'],
    ['an unknown book type', { type: 'poetry' }, 'Unknown type'],
    ['a title that is not text', { title: 123 }, 'title must be text'],
    ['a title that is an object', { title: { $ne: null } }, 'title must be text'],
    [
      'a title over 200 characters',
      { title: 'a'.repeat(201) },
      'title must not exceed 200 characters',
    ],
    [
      'a description over 2000 characters',
      { description: 'a'.repeat(2001) },
      'description must not exceed 2000 characters',
    ],
    [
      'a year that is not whole',
      { publicationYear: 2020.5 },
      'publicationYear must be a whole year',
    ],
    ['a year as text', { publicationYear: '2020' }, 'publicationYear must be a whole year'],
    ['a year before year 1', { publicationYear: 0 }, 'publicationYear must be a whole year'],
    [
      'a year in the future',
      { publicationYear: new Date().getFullYear() + 1 },
      'publicationYear must not be in the future',
    ],
    [
      'a cover that is not a URL',
      { coverUrl: 'forside.jpg' },
      'coverUrl must be an http or https URL',
    ],
    [
      'a cover with another protocol',
      { coverUrl: 'javascript:alert(1)' },
      'coverUrl must be an http or https URL',
    ],
  ])('returns 400 and saves nothing for %s', async (_case, overrides, error) => {
    const { agent } = await signIn();

    await agent.post(donationsPath).send(validDonation(overrides)).expect(400, { error });

    expect(await donations().countDocuments()).toBe(0);
  });

  it('returns 400 when the body is a list instead of a donation', async () => {
    const { agent } = await signIn();

    await agent
      .post(donationsPath)
      .send([validDonation()])
      .expect(400, { error: 'Invalid donation data' });

    expect(await donations().countDocuments()).toBe(0);
  });

  it('returns 401 and saves nothing when not logged in', async () => {
    await request(app)
      .post(donationsPath)
      .send(validDonation())
      .expect(401, { error: 'Authentication required' });

    expect(await donations().countDocuments()).toBe(0);
  });

  it('does not show a pending donation in the catalog or in a search', async () => {
    const { agent } = await signIn();
    await agent.post(donationsPath).send(validDonation()).expect(201);

    const catalog = await agent.get('/api/books').expect(200);
    const search = await agent.get('/api/books').query({ q: 'Brev til en ø' }).expect(200);

    expect(catalog.body).toEqual([]);
    expect(search.body).toEqual([]);
  });
});
