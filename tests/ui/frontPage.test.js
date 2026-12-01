import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';

describe('front page', () => {
  it('serves the front page as HTML', async () => {
    const res = await request(app).get('/');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
  });

  it('shows the project name on the front page', async () => {
    const res = await request(app).get('/');
    const { document } = new JSDOM(res.text).window;

    expect(within(document.body).getByRole('heading', { name: 'Bogreolen' })).toBeTruthy();
  });

  it('serves the front page stylesheet', async () => {
    const res = await request(app).get('/styles.css');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/css/);
  });

  it('still returns JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
