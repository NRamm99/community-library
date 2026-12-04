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

describe('admin book editing', () => {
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
      publicationYear: 2023,
      description: 'En roman om det, vi arver.',
      coverUrl: 'https://example.test/cover.jpg',
      status: 'available',
      ...overrides,
    });
  }

  function storedBooks() {
    return getConnection().db.collection('books').find().sort({ _id: 1 }).toArray();
  }

  function storedLoans() {
    return getConnection().db.collection('loans').find().sort({ _id: 1 }).toArray();
  }

  it('lists every book for an admin, including books that are lost', async () => {
    const { agent } = await signIn();
    const statuses = ['available', 'on_loan', 'needs_reshelving', 'reported_missing', 'lost'];
    const books = await Promise.all(statuses.map((status) => addBook({ status })));
    const before = await storedBooks();

    const { body } = await agent.get(booksPath).expect(200);

    expect(body).toHaveLength(statuses.length);
    expect(body).toEqual(
      expect.arrayContaining(
        books.map((book) =>
          expect.objectContaining({
            id: book._id.toString(),
            title: book.title,
            author: book.author,
            genre: book.genre,
            type: book.type,
            ageGroup: book.ageGroup,
            publicationYear: book.publicationYear,
            description: book.description,
            status: book.status,
          }),
        ),
      ),
    );
    expect(await storedBooks()).toEqual(before);
  });

  it('returns an empty list when there are no books', async () => {
    const { agent } = await signIn();

    await agent.get(booksPath).expect(200, []);
    expect(await storedBooks()).toEqual([]);
  });

  it('updates only the supplied title and preserves the shelf, status and active loan', async () => {
    const { agent, member } = await signIn();
    await seedShelves([{ code: 'A02', genre: 'Romaner' }]);
    const shelf = await findByCode('A02');
    const book = await addBook({ status: 'on_loan', shelfId: shelf._id });
    await createLoan({ book: book._id, borrower: member._id });
    const [before] = await storedBooks();
    const loansBefore = await storedLoans();

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ title: 'En rettet titel' })
      .expect(200);

    expect(body).toMatchObject({
      id: book._id.toString(),
      title: 'En rettet titel',
      author: book.author,
      status: 'on_loan',
      shelf: { code: 'A02', genre: 'Romaner' },
    });
    expect(await storedBooks()).toEqual([{ ...before, title: 'En rettet titel' }]);
    expect(await storedLoans()).toEqual(loansBefore);
  });

  // ASSUMPTION: ADM-13 edits metadata; coverUrl belongs to ADM-14 and shelf/status have their own flows.
  it('updates all editable metadata and makes it visible immediately to other members', async () => {
    const { agent: admin } = await signIn();
    const { agent: member } = await signIn('user');
    const book = await addBook();
    const changes = {
      title: 'Nordens natur',
      author: 'Maja Lund',
      genre: 'Natur',
      type: 'nonfiction',
      ageGroup: 'Unge',
      publicationYear: 2020,
      description: 'En opdateret beskrivelse.',
    };
    const [before] = await storedBooks();

    const { body } = await admin.patch(`${booksPath}/${book._id}`).send(changes).expect(200);

    expect(body).toMatchObject({ id: book._id.toString(), ...changes });
    expect(await storedBooks()).toEqual([{ ...before, ...changes }]);
    const catalog = await member.get('/api/books').expect(200);
    expect(catalog.body).toContainEqual(
      expect.objectContaining({
        id: book._id.toString(),
        title: changes.title,
        author: changes.author,
      }),
    );
    const details = await member.get(`/api/books/${book._id}`).expect(200);
    expect(details.body).toMatchObject({ id: book._id.toString(), ...changes });
  });

  it('clears optional metadata without changing required book information', async () => {
    const { agent } = await signIn();
    const book = await addBook();
    const [before] = await storedBooks();

    const { body } = await agent
      .patch(`${booksPath}/${book._id}`)
      .send({ publicationYear: null, description: null })
      .expect(200);

    expect(body).toMatchObject({ publicationYear: null, description: null });
    // ASSUMPTION: clearing the year removes its stored field; the existing schema validates integer values.
    const expected = { ...before, description: null };
    delete expected.publicationYear;
    expect(await storedBooks()).toEqual([expected]);
  });

  it.each([
    ['empty title', { title: '   ' }],
    ['non-text title', { title: { $ne: null } }],
    ['long title', { title: 'a'.repeat(201) }],
    ['empty author', { author: '' }],
    ['non-text author', { author: 42 }],
    ['long author', { author: 'a'.repeat(201) }],
    ['unknown genre', { genre: 'Unknown' }],
    ['unknown book type', { type: 'unknown' }],
    ['unknown age group', { ageGroup: 'Unknown' }],
    ['non-numeric year', { publicationYear: '2020' }],
    ['fractional year', { publicationYear: 2020.5 }],
    ['negative year', { publicationYear: -1 }],
    ['future year', { publicationYear: new Date().getFullYear() + 1 }],
    ['non-text description', { description: { $set: 'value' } }],
    ['long description', { description: 'a'.repeat(2001) }],
    ['empty update', {}],
    ['array body', []],
    ['status update', { title: 'Changed title', status: 'available' }],
    ['shelf update', { shelfId: '65f0c0ffee0000000000abcd' }],
    ['cover update', { coverUrl: 'https://example.test/other.jpg' }],
  ])('returns 400 for %s and changes nothing', async (_label, input) => {
    const { agent } = await signIn();
    const book = await addBook({ status: 'on_loan' });
    const before = await storedBooks();

    const { body } = await agent.patch(`${booksPath}/${book._id}`).send(input).expect(400);

    expect(body).toEqual({ error: expect.any(String) });
    expect(await storedBooks()).toEqual(before);
  });

  it.each(['not-an-id', '123', '%7B%22%24ne%22%3Anull%7D'])(
    'returns 400 for the malformed book id %s',
    async (bookId) => {
      const { agent } = await signIn();
      await addBook();
      const before = await storedBooks();

      const { body } = await agent
        .patch(`${booksPath}/${bookId}`)
        .send({ title: 'Changed title' })
        .expect(400);

      expect(body).toEqual({ error: expect.any(String) });
      expect(await storedBooks()).toEqual(before);
    },
  );

  it('returns 404 for an unknown book without changing other books', async () => {
    const { agent } = await signIn();
    await addBook();
    const before = await storedBooks();

    const { body } = await agent
      .patch(`${booksPath}/65f0c0ffee0000000000abcd`)
      .send({ title: 'Changed title' })
      .expect(404);

    expect(body).toEqual({ error: expect.any(String) });
    expect(await storedBooks()).toEqual(before);
  });

  it('returns 401 for both admin endpoints without a session', async () => {
    const book = await addBook();
    const before = await storedBooks();

    await request(app).get(booksPath).expect(401, { error: 'Authentication required' });
    await request(app)
      .patch(`${booksPath}/${book._id}`)
      .send({ title: 'Changed title' })
      .expect(401, { error: 'Authentication required' });

    expect(await storedBooks()).toEqual(before);
  });

  it.each(['user', 'volunteer'])(
    'returns 403 for both admin endpoints when the role is %s',
    async (role) => {
      const { agent } = await signIn(role);
      const book = await addBook();
      const before = await storedBooks();

      await agent.get(booksPath).expect(403, { error: 'Insufficient permissions' });
      await agent
        .patch(`${booksPath}/${book._id}`)
        .send({ title: 'Changed title' })
        .expect(403, { error: 'Insufficient permissions' });

      expect(await storedBooks()).toEqual(before);
    },
  );
});
