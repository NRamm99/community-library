import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSessionMiddleware } from '../src/config/session.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { requireAuth } from '../src/middleware/requireAuth.js';
import { requireRole } from '../src/middleware/requireRole.js';
import { create, findById } from '../src/repositories/userRepository.js';
import authRoutes from '../src/routes/authRoutes.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('role-protected routes', () => {
  const getConnection = useTestDatabase();
  const password = randomUUID();
  let passwordHash;
  let app;

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use(createSessionMiddleware(getConnection(), randomBytes(32).toString('hex'), false));
    app.use('/api/auth', authRoutes);
    for (const minimumRole of ['volunteer', 'admin']) {
      app.get(`/test/${minimumRole}`, requireAuth, requireRole(minimumRole), (_req, res) => {
        res.status(204).end();
      });
    }
    app.use(errorHandler);
    passwordHash = await hashPassword(password);
  });

  it.each(['volunteer', 'admin'])(
    'returns 401 for %s access without login',
    async (minimumRole) => {
      await request(app)
        .get(`/test/${minimumRole}`)
        .expect(401, { error: 'Authentication required' });

      expect(await getConnection().db.collection('sessions').countDocuments()).toBe(0);
    },
  );

  it.each([
    [403, 'volunteer', 'user'],
    [204, 'volunteer', 'volunteer'],
    [204, 'volunteer', 'admin'],
    [403, 'admin', 'user'],
    [403, 'admin', 'volunteer'],
    [204, 'admin', 'admin'],
  ])(
    'returns %i when the route requires %s and the member is %s',
    async (status, minimumRole, role) => {
      const member = await create({
        name: 'Test Member',
        email: `${randomUUID()}@example.test`,
        passwordHash,
        role,
      });
      const agent = request.agent(app);
      await agent.post('/api/auth/login').send({ email: member.email, password }).expect(200);

      const body = status === 403 ? { error: 'Insufficient permissions' } : '';
      await agent.get(`/test/${minimumRole}`).expect(status, body);
      expect((await findById(member._id)).role).toBe(role);
      expect(await getConnection().db.collection('sessions').countDocuments()).toBe(1);
    },
  );
});
