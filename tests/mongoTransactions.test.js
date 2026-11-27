import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('MongoDB test database', () => {
  const getConnection = useTestDatabase();

  it('connects application models to the isolated test database', async () => {
    const connection = getConnection();
    expect(mongoose.connection.name).toBe(connection.name);
    expect(connection.name).toMatch(/^community_library_test_[0-9a-f]{32}$/);

    const model = mongoose.model('TestConnectionProbe', new mongoose.Schema({ title: String }));
    const document = await model.create({ title: 'Application connection check' });
    const persisted = await connection.db
      .collection(model.collection.name)
      .findOne({ _id: document._id });
    expect(persisted?.title).toBe(document.title);
  });

  it('saves and reads a document in a transaction', async () => {
    const connection = getConnection();
    const documents = connection.db.collection('transaction_checks');
    const document = { title: 'Transaction check' };

    await connection.transaction(async (session) => {
      await documents.insertOne(document, { session });
      expect(await documents.findOne({ _id: document._id }, { session })).toEqual(document);
    });

    expect(await documents.findOne({ _id: document._id })).toEqual(document);
  });

  it('discards a write when a transaction is aborted', async () => {
    const connection = getConnection();
    const documents = connection.db.collection('transaction_checks');
    const document = { title: 'Aborted transaction' };
    const abort = new Error('Abort transaction');

    await expect(
      connection.transaction(async (session) => {
        await documents.insertOne(document, { session });
        throw abort;
      }),
    ).rejects.toBe(abort);

    expect(await documents.findOne({ _id: document._id })).toBeNull();
  });
});
