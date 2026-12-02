import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { create, findById, list, markHandled } from '../src/repositories/notificationRepository.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const staffAudiences = ['volunteer', 'admin'];

function notification(fields = {}) {
  return {
    audience: 'volunteer',
    type: 'test_notification',
    referenceType: 'book',
    referenceId: new Types.ObjectId(),
    book: { title: 'Test Book', shelf: { code: 'A02', genre: 'Romaner' } },
    ...fields,
  };
}

describe('notificationRepository', () => {
  const getConnection = useTestDatabase();

  it('stores the notification with its creation time and an open handling state', async () => {
    const fields = notification();
    const saved = await create(fields);

    expect(saved).toEqual({
      ...fields,
      _id: expect.any(Types.ObjectId),
      createdAt: expect.any(Date),
      handledAt: null,
    });

    const stored = await getConnection()
      .db.collection('notifications')
      .findOne({ _id: saved._id }, { projection: { __v: 0 } });
    expect(stored).toEqual(saved);
  });

  it('stores a null shelf when the referenced book has no shelf information', async () => {
    const saved = await create(
      notification({ referenceType: 'donation', book: { title: 'Donated Book' } }),
    );

    expect(saved.book).toEqual({ title: 'Donated Book', shelf: null });
  });

  it.each(['open', 'handled'])(
    'lists %s notifications within the requested audience',
    async (status) => {
      const open = await create(notification());
      const handled = await create(notification());
      await markHandled({ id: handled._id, audiences: staffAudiences });
      await create(notification({ audience: 'admin' }));
      const adminHandled = await create(notification({ audience: 'admin' }));
      await markHandled({ id: adminHandled._id, audiences: staffAudiences });

      const messages = await list({ audiences: ['volunteer'], status });

      expect(messages.map(({ _id }) => _id)).toEqual([status === 'open' ? open._id : handled._id]);
    },
  );

  it('orders open notifications by newest first and breaks ties by id', async () => {
    // ASSUMPTION: Newest first with a stable id tie breaker.
    const earlier = await create(notification({ createdAt: new Date('2026-01-01T00:00:00Z') }));
    const newerDate = new Date('2026-01-02T00:00:00Z');
    const newer = await create(notification({ createdAt: newerDate }));
    const newest = await create(notification({ createdAt: newerDate }));

    const messages = await list({ audiences: staffAudiences, status: 'open' });

    expect(messages.map(({ _id }) => _id)).toEqual([newest._id, newer._id, earlier._id]);
  });

  it('finds a notification only within the requested audience', async () => {
    const saved = await create(notification({ audience: 'admin' }));

    expect(await findById({ id: saved._id, audiences: staffAudiences })).toEqual(saved);
    expect(await findById({ id: saved._id, audiences: ['volunteer'] })).toBeNull();
  });

  it('leaves a notification open when a handling update is outside the audience', async () => {
    const saved = await create(notification({ audience: 'admin' }));

    expect(await markHandled({ id: saved._id, audiences: ['volunteer'] })).toBeNull();
    expect(await findById({ id: saved._id, audiences: staffAudiences })).toEqual(saved);
  });

  it('atomically records a handling time for only one of two simultaneous updates', async () => {
    const saved = await create(notification());
    const scope = { id: saved._id, audiences: staffAudiences };

    const results = await Promise.all([markHandled(scope), markHandled(scope)]);
    const [updated] = results.filter(Boolean);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(updated).toEqual({ ...saved, handledAt: expect.any(Date) });
    expect(await findById(scope)).toEqual(updated);
    expect(await markHandled(scope)).toBeNull();
  });

  it('rolls back a notification created in a failed transaction', async () => {
    const connection = getConnection();
    const fields = notification();
    const abort = new Error('Abort notification creation');

    await expect(
      connection.transaction(async (session) => {
        const saved = await create(fields, { session });
        const scope = { id: saved._id, audiences: staffAudiences };
        expect(await findById(scope, { session })).toEqual(saved);
        throw abort;
      }),
    ).rejects.toBe(abort);

    expect(
      await connection.db.collection('notifications').findOne({ referenceId: fields.referenceId }),
    ).toBeNull();
  });

  it('rolls back a handling timestamp when its transaction fails', async () => {
    const connection = getConnection();
    const saved = await create(notification());
    const scope = { id: saved._id, audiences: staffAudiences };
    const abort = new Error('Abort notification handling');

    await expect(
      connection.transaction(async (session) => {
        const updated = await markHandled(scope, { session });
        expect(updated.handledAt).toBeInstanceOf(Date);
        expect(await findById(scope, { session })).toEqual(updated);
        throw abort;
      }),
    ).rejects.toBe(abort);

    expect(await findById(scope)).toEqual(saved);
  });
});
