import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError } from '../src/errors/index.js';
import { findById, updateRole } from '../src/repositories/userRepository.js';
import { changeMemberRole } from '../src/services/memberService.js';

vi.mock('../src/repositories/userRepository.js', () => ({
  findById: vi.fn(),
  updateRole: vi.fn(),
}));

const id = (value) => ({ toString: () => value });

function storedUser({ userId, role = 'admin', isGlobalAdmin = false }) {
  return { _id: id(userId), name: 'Test', email: `${userId}@example.test`, role, isGlobalAdmin };
}

beforeEach(() => vi.resetAllMocks());

describe('changeMemberRole and the global admin', () => {
  it.each(['user', 'volunteer', 'admin'])(
    'throws ConflictError when another admin sets the global admin to %s',
    async (role) => {
      findById.mockResolvedValue(storedUser({ userId: 'global', isGlobalAdmin: true }));

      await expect(
        changeMemberRole({ userId: 'global', role, actorId: 'other-admin' }),
      ).rejects.toBeInstanceOf(ConflictError);

      expect(updateRole).not.toHaveBeenCalled();
    },
  );

  it('throws ConflictError when the global admin changes their own role', async () => {
    findById.mockResolvedValue(storedUser({ userId: 'global', isGlobalAdmin: true }));

    await expect(
      changeMemberRole({ userId: 'global', role: 'user', actorId: 'global' }),
    ).rejects.toThrow('The global admin role cannot be changed');

    expect(updateRole).not.toHaveBeenCalled();
  });

  it('still lets an admin change another admin who is not the global admin', async () => {
    findById.mockResolvedValue(storedUser({ userId: 'admin-2' }));
    updateRole.mockResolvedValue(storedUser({ userId: 'admin-2', role: 'user' }));

    const member = await changeMemberRole({ userId: 'admin-2', role: 'user', actorId: 'admin-1' });

    expect(member).toMatchObject({ id: 'admin-2', role: 'user', isGlobalAdmin: false });
  });

  it('marks the global admin in the returned member', async () => {
    findById.mockResolvedValue(storedUser({ userId: 'member-1', role: 'user' }));
    updateRole.mockResolvedValue(storedUser({ userId: 'member-1', role: 'admin' }));

    const member = await changeMemberRole({ userId: 'member-1', role: 'admin', actorId: 'a' });

    expect(member.isGlobalAdmin).toBe(false);
  });
});
