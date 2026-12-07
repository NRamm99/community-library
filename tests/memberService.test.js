import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAll } from '../src/repositories/userRepository.js';
import { listMembers } from '../src/services/memberService.js';

vi.mock('../src/repositories/userRepository.js', () => ({ findAll: vi.fn() }));

function storedUser(id, name, role) {
  return {
    _id: { toString: () => id },
    name,
    email: `${name.toLowerCase()}@example.test`,
    role,
    isGlobalAdmin: false,
    passwordHash: 'secret-hash',
    sessionVersion: 3,
    passwordResetTokenHash: 'secret-token',
  };
}

beforeEach(() => vi.resetAllMocks());

describe('listMembers', () => {
  it('returns only id, name, email, role and isGlobalAdmin for every member', async () => {
    findAll.mockResolvedValue([
      storedUser('1', 'Alma', 'volunteer'),
      storedUser('2', 'Maja', 'user'),
    ]);

    expect(await listMembers()).toEqual([
      {
        id: '1',
        name: 'Alma',
        email: 'alma@example.test',
        role: 'volunteer',
        isGlobalAdmin: false,
      },
      { id: '2', name: 'Maja', email: 'maja@example.test', role: 'user', isGlobalAdmin: false },
    ]);
  });

  it('returns an empty list when there are no members', async () => {
    findAll.mockResolvedValue([]);

    expect(await listMembers()).toEqual([]);
  });
});
