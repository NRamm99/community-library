import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { savePing } from '../src/repositories/pingRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const path = '/api/admin/loans/follow-up';
const day = 24 * 60 * 60 * 1000;

describe('GET /api/admin/loans/follow-up', () => {
  const connection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({ connection: connection(), sessionSecret: randomBytes(32).toString('hex') });
    passwordHash = await hashPassword(password);
  });

  function addUser(role = 'user', name = 'Alma Holm') {
    return createUser({ email: `${randomUUID()}@example.test`, passwordHash, role, name });
  }

  async function signIn(role = 'admin') {
    const user = await addUser(role, 'Signed In');
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return agent;
  }

  function addBook(title = 'Brev til en ø') {
    return createBook({
      title,
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'on_loan',
    });
  }

  // Creates a loan that started `days` ago, with one ping from a new member per ping.
  async function addLoan({ days, pings = 0, active = true, book } = {}) {
    const borrower = await addUser('user', 'Private Borrower');
    const loanBook = book ?? (await addBook());
    const loan = await createLoan({
      book: loanBook._id,
      borrower: borrower._id,
      loanedAt: new Date(Date.now() - days * day),
      active,
      returnedAt: active ? null : new Date(),
    });
    const senders = [];
    for (let count = 0; count < pings; count += 1) {
      const sender = await addUser('user', `Secret Sender ${count}`);
      await savePing({ loan: loan._id, sender: sender._id });
      senders.push(sender);
    }
    return { loan, book: loanBook, borrower, senders };
  }

  function loanIds(body) {
    return body.map(({ id }) => id);
  }

  it('returns a long loan with pings with book, loan date, days, ping count and borrower contact', async () => {
    const agent = await signIn();
    const { loan, book, borrower } = await addLoan({ days: 130, pings: 2 });

    await agent
      .get(`${path}?minDays=120`)
      .expect('Cache-Control', 'no-store')
      .expect(200, [
        {
          id: loan._id.toString(),
          book: { id: book._id.toString(), title: book.title, author: book.author },
          borrower: { id: borrower._id.toString(), name: borrower.name, email: borrower.email },
          loanedAt: loan.loanedAt.toISOString(),
          days: 130,
          pingCount: 2,
        },
      ]);
  });

  it('leaves out a long loan without pings and a short loan with pings', async () => {
    const agent = await signIn();
    const included = await addLoan({ days: 130, pings: 1 });
    await addLoan({ days: 130, pings: 0 });
    await addLoan({ days: 60, pings: 1 });

    const { body } = await agent.get(`${path}?minDays=120`).expect(200);
    expect(loanIds(body)).toEqual([included.loan._id.toString()]);
  });

  it('leaves out returned loans even when they were pinged', async () => {
    const agent = await signIn();
    await addLoan({ days: 200, pings: 1, active: false });

    await agent.get(`${path}?minDays=120`).expect(200, []);
  });

  it('counts only pings on the current loan, not on an earlier loan of the same book', async () => {
    const agent = await signIn();
    const earlier = await addLoan({ days: 300, pings: 2, active: false });
    const current = await addLoan({ days: 150, pings: 1, book: earlier.book });

    const { body } = await agent.get(`${path}?minDays=120`).expect(200);
    expect(loanIds(body)).toEqual([current.loan._id.toString()]);
    expect(body[0].pingCount).toBe(1);
  });

  // ASSUMPTION: a loan is included from the day it reaches minDays (at least minDays old).
  it('uses 120 days when minDays is missing', async () => {
    const agent = await signIn();
    const longEnough = await addLoan({ days: 121, pings: 1 });
    await addLoan({ days: 119, pings: 1 });

    const { body } = await agent.get(path).expect(200);
    expect(loanIds(body)).toEqual([longEnough.loan._id.toString()]);
  });

  it('uses the limit the admin chooses', async () => {
    const agent = await signIn();
    const longEnough = await addLoan({ days: 45, pings: 1 });
    await addLoan({ days: 35, pings: 1 });

    const { body } = await agent.get(`${path}?minDays=40`).expect(200);
    expect(loanIds(body)).toEqual([longEnough.loan._id.toString()]);
  });

  it('lists the longest loan first', async () => {
    const agent = await signIn();
    const shorter = await addLoan({ days: 130, pings: 1 });
    const longest = await addLoan({ days: 250, pings: 1 });

    const { body } = await agent.get(path).expect(200);
    expect(loanIds(body)).toEqual([longest.loan._id.toString(), shorter.loan._id.toString()]);
  });

  it('never reveals who sent the pings', async () => {
    const agent = await signIn();
    const { senders } = await addLoan({ days: 130, pings: 2 });

    const { text } = await agent.get(path).expect(200);
    for (const sender of senders) {
      expect(text).not.toContain(sender._id.toString());
      expect(text).not.toContain(sender.name);
      expect(text).not.toContain(sender.email);
    }
  });

  it('does not change loans or pings', async () => {
    const agent = await signIn();
    await addLoan({ days: 130, pings: 1 });
    const state = async () => ({
      loans: await connection().db.collection('loans').find().toArray(),
      pings: await connection().db.collection('pings').find().toArray(),
    });
    const before = await state();

    await agent.get(path).expect(200);
    expect(await state()).toEqual(before);
  });

  // ASSUMPTION: minDays must be a whole number from 1 to 3650 (ten years).
  it.each([
    ['text', 'minDays=abc'],
    ['empty', 'minDays='],
    ['zero', 'minDays=0'],
    ['negative', 'minDays=-5'],
    ['decimal', 'minDays=1.5'],
    ['too large', 'minDays=3651'],
    ['repeated', 'minDays=30&minDays=60'],
  ])('returns 400 for a %s minDays', async (_label, query) => {
    const agent = await signIn();
    await agent
      .get(`${path}?${query}`)
      .expect(400, { error: 'minDays must be a whole number from 1 to 3650' });
  });

  it('returns 401 without a session', async () => {
    await request(app).get(path).expect(401, { error: 'Authentication required' });
  });

  it.each(['user', 'volunteer'])(
    'returns 403 when a %s asks for the follow-up list',
    async (role) => {
      const agent = await signIn(role);
      await addLoan({ days: 130, pings: 1 });

      await agent.get(path).expect(403, { error: 'Insufficient permissions' });
    },
  );
});
