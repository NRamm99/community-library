import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import { findById, updateRole } from '../src/repositories/userRepository.js';
import { changeMemberRole } from '../src/services/memberService.js';

vi.mock('../src/repositories/userRepository.js', () => ({
  findById: vi.fn(),
  updateRole: vi.fn(),
}));

const id = (value) => ({ toString: () => value });

function storedUser(role = 'user') {
  return {
    _id: id('member-1'),
    name: 'Maja Lund',
    email: 'maja@example.test',
    role,
    isGlobalAdmin: false,
  };
}

beforeEach(() => vi.resetAllMocks());

describe('changeMemberRole', () => {
  it('returns the member with the new role and only public fields', async () => {
    findById.mockResolvedValue(storedUser());
    updateRole.mockResolvedValue(storedUser('volunteer'));

    const member = await changeMemberRole({
      userId: 'member-1',
      role: 'volunteer',
      actorId: 'admin-1',
    });

    expect(member).toEqual({
      id: 'member-1',
      name: 'Maja Lund',
      email: 'maja@example.test',
      role: 'volunteer',
      isGlobalAdmin: false,
    });
  });

  it.each([['superuser'], [undefined], [2], [{ $ne: null }]])(
    'throws ValidationError for the role %o',
    async (role) => {
      findById.mockResolvedValue(storedUser());

      await expect(
        changeMemberRole({ userId: 'member-1', role, actorId: 'admin-1' }),
      ).rejects.toBeInstanceOf(ValidationError);
    },
  );

  it('throws NotFoundError when the member does not exist', async () => {
    findById.mockResolvedValue(null);

    await expect(
      changeMemberRole({ userId: 'missing', role: 'admin', actorId: 'admin-1' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws ConflictError when an admin changes their own role', async () => {
    findById.mockResolvedValue(storedUser('admin'));

    await expect(
      changeMemberRole({ userId: 'member-1', role: 'user', actorId: 'member-1' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
