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

const myLoansPath = '/api/me/loans';
const day = 24 * 60 * 60 * 1000;

describe('ping count in GET /api/me/loans', () => {
  const connection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({ connection: connection(), sessionSecret: randomBytes(32).toString('hex') });
    passwordHash = await hashPassword(password);
  });

  function addMember(name = 'Maja Lund') {
    return createUser({ email: `${randomUUID()}@example.test`, passwordHash, role: 'user', name });
  }

  async function signIn() {
    const member = await addMember();
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: member.email, password }).expect(200);
    return { agent, member };
  }

  function addBook(title = 'Natten har øjne') {
    return createBook({
      title,
      author: 'Lea Nørgaard',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status: 'on_loan',
    });
  }

  // A loan that started 40 days ago, pinged once by each new member.
  async function addLoan({ borrower, book, pings = 0, active = true }) {
    const loan = await createLoan({
      book: (book ?? (await addBook()))._id,
      borrower: borrower._id,
      loanedAt: new Date(Date.now() - 40 * day),
      active,
      returnedAt: active ? null : new Date(),
    });
    const senders = [];
    for (let count = 0; count < pings; count += 1) {
      const sender = await addMember(`Secret Sender ${count}`);
      await savePing({ loan: loan._id, sender: sender._id });
      senders.push(sender);
    }
    return { loan, senders };
  }

  it('shows how many members have pinged the member’s own loan', async () => {
    const { agent, member } = await signIn();
    const { loan } = await addLoan({ borrower: member, pings: 2 });

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body).toEqual([expect.objectContaining({ id: loan._id.toString(), pingCount: 2 })]);
  });

  it('shows 0 for a loan nobody has pinged', async () => {
    const { agent, member } = await signIn();
    await addLoan({ borrower: member });

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body[0].pingCount).toBe(0);
  });

  it('never reveals who sent the pings', async () => {
    const { agent, member } = await signIn();
    const { senders } = await addLoan({ borrower: member, pings: 2 });

    const { text } = await agent.get(myLoansPath).expect(200);

    for (const sender of senders) {
      expect(text).not.toContain(sender._id.toString());
      expect(text).not.toContain(sender.name);
      expect(text).not.toContain(sender.email);
    }
  });

  it('does not count pings from an earlier loan of the same book on a new loan', async () => {
    const { agent, member } = await signIn();
    const book = await addBook();
    await addLoan({ borrower: await addMember('Earlier Borrower'), book, pings: 3, active: false });
    await addLoan({ borrower: member, book, pings: 1 });

    const { body } = await agent.get(myLoansPath).expect(200);

    expect(body.map(({ pingCount }) => pingCount)).toEqual([1]);
  });

  // The issue asks for this case. The rule itself comes from BRU-08: /api/me/loans only reads
  // the loans of the signed-in member, so this test also passed before BRU-13.
  it('does not show another member’s pinged loan', async () => {
    const { agent } = await signIn();
    await addLoan({ borrower: await addMember('Elias Brandt'), pings: 2 });

    await agent.get(myLoansPath).expect(200, []);
  });

  it('does not change loans or pings', async () => {
    const { agent, member } = await signIn();
    await addLoan({ borrower: member, pings: 1 });
    const state = async () => ({
      loans: await connection().db.collection('loans').find().toArray(),
      pings: await connection().db.collection('pings').find().toArray(),
    });
    const before = await state();

    await agent.get(myLoansPath).expect(200);

    expect(await state()).toEqual(before);
  });
});
