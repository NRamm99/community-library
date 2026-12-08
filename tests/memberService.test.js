import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countBorrowerIncidents } from '../src/repositories/reportRepository.js';
import { findAll } from '../src/repositories/userRepository.js';
import { listMembers } from '../src/services/memberService.js';

vi.mock('../src/repositories/userRepository.js', () => ({ findAll: vi.fn() }));
vi.mock('../src/repositories/reportRepository.js', () => ({ countBorrowerIncidents: vi.fn() }));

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

beforeEach(() => {
  vi.resetAllMocks();
  countBorrowerIncidents.mockResolvedValue(new Map());
});

describe('listMembers', () => {
  it('returns only id, name, email, role, isGlobalAdmin and incidentCount for every member', async () => {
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
        incidentCount: 0,
      },
      {
        id: '2',
        name: 'Maja',
        email: 'maja@example.test',
        role: 'user',
        isGlobalAdmin: false,
        incidentCount: 0,
      },
    ]);
  });

  it('gives every member the number of lost or damaged books reported for them', async () => {
    findAll.mockResolvedValue([
      storedUser('1', 'Alma', 'volunteer'),
      storedUser('2', 'Maja', 'user'),
    ]);
    countBorrowerIncidents.mockResolvedValue(new Map([['2', 3]]));

    const members = await listMembers();

    expect(members.map(({ id, incidentCount }) => [id, incidentCount])).toEqual([
      ['1', 0],
      ['2', 3],
    ]);
  });

  it('returns an empty list when there are no members', async () => {
    findAll.mockResolvedValue([]);

    expect(await listMembers()).toEqual([]);
  });
});
