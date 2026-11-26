import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { connectMongo } from '../../src/config/db.js';

const defaultUri = 'mongodb://127.0.0.1:27018/?replicaSet=library-test&directConnection=true';

export function useTestDatabase() {
  let connection;

  beforeAll(async () => {
    const { parsed } = config({ processEnv: {}, quiet: true });
    const uri = process.env.MONGODB_TEST_URI || parsed?.MONGODB_TEST_URI || defaultUri;
    const dbName = `community_library_test_${randomUUID().replaceAll('-', '')}`;

    try {
      const testConnection = await connectMongo(uri, { dbName, serverSelectionTimeoutMS: 5000 });
      if (testConnection.name !== dbName) {
        throw new Error('The MongoDB connection is already using another database.');
      }
      connection = testConnection;
    } catch (cause) {
      throw new Error(
        'Could not connect to test MongoDB. Run docker compose -f compose.test.yaml up -d --wait or set MONGODB_TEST_URI.',
        { cause },
      );
    }
  });

  afterEach(async () => {
    if (connection?.readyState !== mongoose.STATES.connected) return;
    const collections = await connection.db.collections();
    for (const collection of collections) await collection.deleteMany({});
  });

  afterAll(async () => {
    if (!connection) return;
    try {
      if (connection.readyState === mongoose.STATES.connected) await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  return () => connection;
}
