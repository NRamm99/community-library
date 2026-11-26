import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../src/errors/index.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

function requestError(error) {
  const app = express();
  app.get('/error', () => {
    throw error;
  });
  app.use(errorHandler);
  return request(app).get('/error');
}

describe('errorHandler middleware', () => {
  it.each([
    [400, ValidationError],
    [401, UnauthorizedError],
    [403, ForbiddenError],
    [404, NotFoundError],
    [409, ConflictError],
    [502, ExternalServiceError],
  ])('returns %i and the message for a typed error', async (status, ErrorType) => {
    const message = 'Request could not be completed';
    const response = await requestError(new ErrorType(message));

    expect(response.status).toBe(status);
    expect(response.body).toEqual({ error: message });
  });

  it('returns a generic 500 without the original message or stack for an unknown error', async () => {
    const response = await requestError(new Error('Unexpected database details'));

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal server error' });
  });
});
