import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchBooks } from '../src/clients/openLibraryClient.js';
import { createApp } from '../src/app.js';
import { ExternalServiceError } from '../src/errors/index.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

// Open Library is always mocked here, so these tests never call the real service.
vi.mock('../src/clients/openLibraryClient.js', () => ({ searchBooks: vi.fn() }));

const lookupPath = '/api/book-lookup';
const found = [
  {
    title: 'The Hobbit',
    author: 'J.R.R. Tolkien',
    publicationYear: 1937,
    coverUrl: 'https://covers.openlibrary.org/b/id/14627509-M.jpg',
  },
];

describe('GET /api/book-lookup', () => {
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

  beforeEach(() => {
    vi.resetAllMocks();
    searchBooks.mockResolvedValue(found);
  });

  async function signIn(role = 'user') {
    const email = `${randomUUID()}@example.test`;
    await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return agent;
  }

  it.each(['user', 'volunteer', 'admin'])(
    'returns the books Open Library finds for a %s',
    async (role) => {
      const agent = await signIn(role);

      const { body } = await agent.get(lookupPath).query({ q: 'hobbit' }).expect(200);

      expect(body).toEqual(found);
      expect(searchBooks).toHaveBeenCalledWith('hobbit');
    },
  );

  it('returns an empty list when nothing is found', async () => {
    searchBooks.mockResolvedValue([]);
    const agent = await signIn();

    const { body } = await agent.get(lookupPath).query({ q: 'qwertyuiop' }).expect(200);

    expect(body).toEqual([]);
  });

  it('returns 401 without a session and does not call Open Library', async () => {
    const { body } = await request(app).get(lookupPath).query({ q: 'hobbit' }).expect(401);

    expect(body).toEqual({ error: 'Authentication required' });
    expect(searchBooks).not.toHaveBeenCalled();
  });

  it.each([
    ['q is missing', ''],
    ['q is empty', 'q='],
    ['q is only one character', 'q=a'],
    ['q is only spaces', 'q=%20%20%20'],
    ['q is too long', `q=${'a'.repeat(101)}`],
    ['q is repeated', 'q=hobbit&q=ring'],
    ['q is sent as an object', 'q[$ne]=x'],
  ])('returns 400 and does not call Open Library when %s', async (_case, queryString) => {
    const agent = await signIn();

    const { body } = await agent.get(`${lookupPath}?${queryString}`).expect(400);

    expect(body).toEqual({ error: expect.any(String) });
    expect(searchBooks).not.toHaveBeenCalled();
  });

  it('returns 502 with a plain message when Open Library fails', async () => {
    searchBooks.mockRejectedValue(new ExternalServiceError('Book search is currently unavailable'));
    const agent = await signIn();

    const { body } = await agent.get(lookupPath).query({ q: 'hobbit' }).expect(502);

    expect(body).toEqual({ error: 'Book search is currently unavailable' });
  });
});
