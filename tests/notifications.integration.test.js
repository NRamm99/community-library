import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const notificationsPath = '/api/notifications';
const handledPath = (id) => `${notificationsPath}/${id}/handled`;

describe('notifications API', () => {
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

  function notifications() {
    return getConnection().db.collection('notifications');
  }

  async function logIn(role) {
    const user = await createUser({
      name: 'Test Member',
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role,
    });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    return agent;
  }

  async function insertNotification(overrides = {}) {
    const notification = {
      _id: new Types.ObjectId(),
      audience: 'volunteer',
      type: 'test_notice',
      referenceType: 'book',
      referenceId: new Types.ObjectId(),
      book: { title: 'Test Book', shelf: { code: 'A02', genre: 'Romaner' } },
      createdAt: new Date('2026-01-02T09:00:00Z'),
      handledAt: null,
      ...overrides,
    };
    await notifications().insertOne(notification);
    return notification;
  }

  it('lets volunteers see their audience and only public book and shelf fields', async () => {
    const visible = await insertNotification({
      reportedBy: { name: 'Private Reporter' },
      returnedBy: new Types.ObjectId(),
      book: {
        title: 'Test Book',
        reportedBy: new Types.ObjectId(),
        shelf: { code: 'A02', genre: 'Romaner', memberId: new Types.ObjectId() },
      },
    });
    await insertNotification({ audience: 'admin' });
    const volunteer = await logIn('volunteer');

    await volunteer.get(`${notificationsPath}?status=open`).expect(200, [
      {
        id: visible._id.toString(),
        audience: 'volunteer',
        type: 'test_notice',
        referenceType: 'book',
        referenceId: visible.referenceId.toString(),
        book: { title: 'Test Book', shelf: { code: 'A02', genre: 'Romaner' } },
        createdAt: visible.createdAt.toISOString(),
        handledAt: null,
      },
    ]);
  });

  it('lets admins see both audiences, including a donation without a shelf', async () => {
    const volunteerNotice = await insertNotification();
    const adminNotice = await insertNotification({
      audience: 'admin',
      referenceType: 'donation',
      book: { title: 'Donated Book', shelf: null },
    });
    const admin = await logIn('admin');

    const { body } = await admin.get(notificationsPath).expect(200);

    expect(body).toHaveLength(2);
    expect(body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: volunteerNotice._id.toString(), audience: 'volunteer' }),
        expect.objectContaining({
          id: adminNotice._id.toString(),
          audience: 'admin',
          book: { title: 'Donated Book', shelf: null },
        }),
      ]),
    );
  });

  it('only lists open notifications when status is omitted', async () => {
    // ASSUMPTION: The default status is open.
    const open = await insertNotification();
    await insertNotification({ handledAt: new Date('2026-01-02T10:00:00Z') });
    const volunteer = await logIn('volunteer');

    const { body } = await volunteer.get(notificationsPath).expect(200);

    expect(body.map(({ id }) => id)).toEqual([open._id.toString()]);
  });

  it('only lists handled notifications within the requested audience', async () => {
    const handledAt = new Date('2026-01-02T10:00:00Z');
    const handled = await insertNotification({ handledAt });
    await insertNotification({ audience: 'admin', handledAt });
    await insertNotification();
    const volunteer = await logIn('volunteer');

    const { body } = await volunteer.get(`${notificationsPath}?status=handled`).expect(200);

    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      id: handled._id.toString(),
      handledAt: handledAt.toISOString(),
    });
  });

  it('returns an empty list when there are no matching notifications', async () => {
    const volunteer = await logIn('volunteer');
    await volunteer.get(`${notificationsPath}?status=handled`).expect(200, []);
  });

  it.each(['get', 'patch'])('returns 401 for %s without login', async (method) => {
    const path = method === 'get' ? notificationsPath : handledPath(new Types.ObjectId());
    await request(app)[method](path).expect(401, { error: 'Authentication required' });
  });

  it.each(['get', 'patch'])('returns 403 for %s as a regular member', async (method) => {
    const notice = await insertNotification();
    const user = await logIn('user');
    const path = method === 'get' ? notificationsPath : handledPath(notice._id);

    await user[method](path).expect(403, { error: 'Insufficient permissions' });
    expect((await notifications().findOne({ _id: notice._id })).handledAt).toBeNull();
  });

  it.each(['status=unread', 'status=open&status=handled'])(
    'rejects invalid status query %s',
    async (query) => {
      const volunteer = await logIn('volunteer');
      const response = await volunteer.get(`${notificationsPath}?${query}`).expect(400);
      expect(response.body).toEqual({ error: expect.any(String) });
    },
  );

  it('marks a visible notification once and keeps the original handled time on a retry', async () => {
    const notice = await insertNotification({ audience: 'admin' });
    const admin = await logIn('admin');
    const path = handledPath(notice._id);

    const { body } = await admin.patch(path).expect(200);
    expect(body).toMatchObject({ id: notice._id.toString(), handledAt: expect.any(String) });
    const stored = await notifications().findOne({ _id: notice._id });
    expect(stored.handledAt.toISOString()).toBe(body.handledAt);

    await admin.patch(path).expect(409);
    const afterRetry = await notifications().findOne({ _id: notice._id });
    expect(afterRetry.handledAt).toEqual(stored.handledAt);
  });

  it('accepts one of two concurrent requests to handle the same notification', async () => {
    const notice = await insertNotification();
    const volunteer = await logIn('volunteer');
    const path = handledPath(notice._id);

    const responses = await Promise.all([volunteer.patch(path), volunteer.patch(path)]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { body } = responses.find(({ status }) => status === 200);
    expect((await notifications().findOne({ _id: notice._id })).handledAt.toISOString()).toBe(
      body.handledAt,
    );
  });

  it('conceals an admin notification from a volunteer and leaves it open', async () => {
    // ASSUMPTION: An out-of-scope notification is treated like an unknown ID.
    const notice = await insertNotification({ audience: 'admin' });
    const volunteer = await logIn('volunteer');

    const hidden = await volunteer.patch(handledPath(notice._id)).expect(404);
    const unknown = await volunteer.patch(handledPath(new Types.ObjectId())).expect(404);

    expect(hidden.body).toEqual({ error: 'Notification not found' });
    expect(hidden.body).toEqual(unknown.body);
    expect((await notifications().findOne({ _id: notice._id })).handledAt).toBeNull();
  });

  it('returns 400 for an invalid notification ID', async () => {
    const volunteer = await logIn('volunteer');
    const { body } = await volunteer.patch(handledPath('invalid-id')).expect(400);
    expect(body).toEqual({ error: expect.any(String) });
  });
});
