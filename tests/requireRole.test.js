import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '../src/errors/index.js';
import { requireRole } from '../src/middleware/requireRole.js';

describe('requireRole', () => {
  it.each([
    ['user', 'user'],
    ['user', 'volunteer'],
    ['user', 'admin'],
    ['volunteer', 'volunteer'],
    ['volunteer', 'admin'],
    ['admin', 'admin'],
  ])('allows %s access when the current role is %s', (minimumRole, role) => {
    const next = vi.fn();

    requireRole(minimumRole)({ user: { role } }, undefined, next);

    expect(next.mock.calls).toEqual([[]]);
  });

  it.each([
    ['volunteer', 'user'],
    ['admin', 'user'],
    ['admin', 'volunteer'],
    ['user', 'unknown'],
  ])('forbids %s access when the current role is %s', (minimumRole, role) => {
    const next = vi.fn();

    requireRole(minimumRole)({ user: { role } }, undefined, next);

    expect(next.mock.calls).toEqual([[expect.any(ForbiddenError)]]);
  });

  it.each(['user', 'volunteer', 'admin'])(
    'requires authentication for %s access',
    (minimumRole) => {
      const next = vi.fn();

      requireRole(minimumRole)({}, undefined, next);

      expect(next.mock.calls).toEqual([[expect.any(UnauthorizedError)]]);
    },
  );

  it('rejects an invalid minimum role when creating the middleware', () => {
    expect(() => requireRole('unknown')).toThrow(TypeError);
  });
});
