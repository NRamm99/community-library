import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';

describe('notFound middleware', () => {
  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/unknown');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
