import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { Notification } from '../src/models/notification.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { closeDonationNotification } from '../src/services/notificationService.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const payload = {
  title: 'Brev til en ø',
  author: 'Iben Vang',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
};

describe('new donation notifications', () => {
  const connection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({ connection: connection(), sessionSecret: randomBytes(32).toString('hex') });
    passwordHash = await hashPassword(password);
  });

  async function signIn(role = 'user') {
    const email = `${randomUUID()}@example.test`;
    await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return agent;
  }

  async function donate() {
    const member = await signIn();
    const { body } = await member.post('/api/donations').send(payload).expect(201);
    return body;
  }

  const collection = (name) => connection().db.collection(name);

  it('creates exactly one open notification for admins and hides it from volunteers', async () => {
    const donation = await donate();
    const admin = await signIn('admin');
    const volunteer = await signIn('volunteer');

    expect(await collection('notifications').countDocuments()).toBe(1);
    const { body } = await admin.get('/api/notifications').expect(200);
    expect(body).toEqual([
      expect.objectContaining({
        audience: 'admin',
        type: 'new_donation',
        referenceType: 'donation',
        referenceId: donation.id,
        book: { title: payload.title, shelf: null },
        handledAt: null,
      }),
    ]);
    await volunteer.get('/api/notifications').expect(200, []);
  });

  it('rolls back the staged donation if the notification insert fails', async () => {
    const member = await signIn();
    let stagedDonation;
    const insert = vi
      .spyOn(Notification.collection, 'insertOne')
      .mockImplementationOnce(async ({ referenceId }, { session }) => {
        stagedDonation = await collection('donations').findOne({ _id: referenceId }, { session });
        throw new Error('Simulated notification insert failure');
      });
    try {
      await member
        .post('/api/donations')
        .send(payload)
        .expect(500, { error: 'Internal server error' });
      expect(stagedDonation).toMatchObject({ title: payload.title, status: 'pending' });
      expect(await collection('donations').countDocuments()).toBe(0);
      expect(await collection('notifications').countDocuments()).toBe(0);
    } finally {
      insert.mockRestore();
    }
  });

  it.each(['approved', 'rejected'])(
    'closes only the notification for a donation going to %s',
    async (status) => {
      const donation = await donate();
      const other = await donate();
      const admin = await signIn('admin');
      const before = (await admin.get('/api/notifications').expect(200)).body;
      const original = before.find(({ referenceId }) => referenceId === donation.id);

      // The approval and rejection routes will call this helper with their transaction session.
      await connection().transaction(async (session) => {
        await collection('donations').updateOne(
          { _id: new Types.ObjectId(donation.id) },
          { $set: { status } },
          { session },
        );
        await closeDonationNotification(donation.id, { session });
      });

      const open = await admin.get('/api/notifications').expect(200);
      const handled = await admin.get('/api/notifications?status=handled').expect(200);
      expect(open.body.map(({ referenceId }) => referenceId)).toEqual([other.id]);
      expect(handled.body).toEqual([{ ...original, handledAt: expect.any(String) }]);
    },
  );

  it('preserves the open notification if the treatment transaction aborts', async () => {
    const donation = await donate();
    const id = new Types.ObjectId(donation.id);
    let stagedNotification;
    await expect(
      connection().transaction(async (session) => {
        await closeDonationNotification(donation.id, { session });
        stagedNotification = await collection('notifications').findOne(
          { referenceId: id },
          { session },
        );
        throw new Error('Simulated donation treatment failure');
      }),
    ).rejects.toThrow('Simulated donation treatment failure');
    expect(stagedNotification.handledAt).toBeInstanceOf(Date);
    expect(await collection('notifications').findOne({ referenceId: id })).toMatchObject({
      handledAt: null,
    });
  });
});
