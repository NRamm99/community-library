import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const path = '/api/admin/loans';

describe('admin loan reads', () => {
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

  async function addLoan({ active = true, day = '17' } = {}) {
    const borrower = await addUser('user');
    const book = await createBook({
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: active ? 'on_loan' : 'available',
    });
    const loan = await createLoan({
      book: book._id,
      borrower: borrower._id,
      loanedAt: new Date(`2026-11-${day}T12:00:00Z`),
      active,
      returnedAt: active ? null : new Date('2026-11-20T12:00:00Z'),
    });
    const summary = {
      id: loan._id.toString(),
      loanedAt: loan.loanedAt.toISOString(),
      book: { id: book._id.toString(), title: book.title, author: book.author },
      borrower: { id: borrower._id.toString(), name: borrower.name },
    };
    return { loan, summary };
  }

  it('lists only active loans in date order and breaks ties by id', async () => {
    const agent = await signIn();
    const recent = await addLoan();
    const oldest = await addLoan({ day: '12' });
    const sameDay = await addLoan({ day: '12' });
    await addLoan({ active: false, day: '10' });
    await agent
      .get(path)
      .expect(200, [oldest.summary, sameDay.summary, recent.summary])
      .expect('Cache-Control', 'no-store');
  });

  it('returns an empty list when all loans have been returned', async () => {
    const agent = await signIn();
    await addLoan({ active: false });
    await agent.get(path).expect(200, []);
  });

  it.each([true, false])('returns details for a known loan with active=%s', async (active) => {
    const agent = await signIn();
    const { loan, summary } = await addLoan({ active });
    await agent
      .get(`${path}/${summary.id}`)
      .expect(200, {
        ...summary,
        active,
        returnedAt: loan.returnedAt?.toISOString() ?? null,
      })
      .expect('Cache-Control', 'no-store');
  });

  it('preserves a loan with missing references', async () => {
    const agent = await signIn();
    const loan = await createLoan({ book: new Types.ObjectId(), borrower: new Types.ObjectId() });
    const summary = {
      id: loan._id.toString(),
      loanedAt: loan.loanedAt.toISOString(),
      book: null,
      borrower: null,
    };
    await agent.get(path).expect(200, [summary]);
    await agent
      .get(`${path}/${loan._id}`)
      .expect(200, { ...summary, active: true, returnedAt: null });
  });

  it('returns 400 for an invalid id and 404 for an unknown id', async () => {
    const agent = await signIn();
    await agent.get(`${path}/invalid`).expect(400, { error: 'Invalid loan id' });
    await agent.get(`${path}/${new Types.ObjectId()}`).expect(404, { error: 'Loan not found' });
  });

  it('requires a session on both routes', async () => {
    for (const url of [path, `${path}/${new Types.ObjectId()}`]) {
      await request(app).get(url).expect(401, { error: 'Authentication required' });
    }
  });

  it.each(['user', 'volunteer'])('denies a %s access to borrower identity', async (role) => {
    const agent = await signIn(role);
    const { summary } = await addLoan();
    for (const url of [path, `${path}/${summary.id}`]) {
      await agent.get(url).expect(403, { error: 'Insufficient permissions' });
    }
    for (const url of ['/api/books', `/api/books/${summary.book.id}`]) {
      const { text } = await agent.get(url).expect(200);
      expect(text).not.toContain('borrower');
      expect(text).not.toContain(summary.borrower.id);
      expect(text).not.toContain(summary.borrower.name);
    }
  });
});
