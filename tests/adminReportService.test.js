import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../src/errors/index.js';
import * as reports from '../src/repositories/reportRepository.js';
import { findById } from '../src/repositories/userRepository.js';
import { listIncidents, listMemberIncidents } from '../src/services/adminReportService.js';

vi.mock('../src/repositories/reportRepository.js', () => ({ findIncidents: vi.fn() }));
vi.mock('../src/repositories/userRepository.js', () => ({ findById: vi.fn() }));

const memberId = new Types.ObjectId();
const bookId = new Types.ObjectId();

function storedIncident(overrides = {}) {
  return {
    _id: new Types.ObjectId(),
    type: 'lost_by_borrower',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    note: 'Faldt i havet',
    userId: { _id: memberId, name: 'Maja Lund', email: 'maja@example.test', passwordHash: 'x' },
    bookId: { _id: bookId, title: 'Havet imellem os', author: 'Alma Beck', status: 'lost' },
    loanId: new Types.ObjectId(),
    closedAt: null,
    resolution: null,
    ...overrides,
  };
}

beforeEach(() => vi.resetAllMocks());

describe('listIncidents', () => {
  it('returns only id, type, date, note, member name and book title and author', async () => {
    const stored = storedIncident();
    reports.findIncidents.mockResolvedValue([stored]);

    expect(await listIncidents({})).toEqual([
      {
        id: stored._id.toString(),
        type: 'lost_by_borrower',
        createdAt: stored.createdAt,
        note: 'Faldt i havet',
        member: { id: memberId.toString(), name: 'Maja Lund' },
        book: { id: bookId.toString(), title: 'Havet imellem os', author: 'Alma Beck' },
      },
    ]);
  });

  it('asks for every incident when no type is given', async () => {
    reports.findIncidents.mockResolvedValue([]);

    await listIncidents({});

    expect(reports.findIncidents).toHaveBeenCalledWith({ type: undefined });
  });

  it.each(['lost_by_borrower', 'damaged_by_borrower', 'damaged_at_loan', 'worn_out'])(
    'filters on the type %s',
    async (type) => {
      reports.findIncidents.mockResolvedValue([]);

      await listIncidents({ type });

      expect(reports.findIncidents).toHaveBeenCalledWith({ type });
    },
  );

  it.each([
    ['not_on_shelf', 'not_on_shelf'],
    ['an unknown type', 'stolen'],
    ['a repeated type', ['worn_out', 'worn_out']],
    ['an object', { $ne: null }],
    ['an empty string', ''],
  ])('rejects %s with a ValidationError', async (_name, type) => {
    await expect(listIncidents({ type })).rejects.toBeInstanceOf(ValidationError);
    expect(reports.findIncidents).not.toHaveBeenCalled();
  });

  it('keeps an incident whose member or book no longer exists', async () => {
    reports.findIncidents.mockResolvedValue([storedIncident({ userId: null, bookId: null })]);

    const [incident] = await listIncidents({});

    expect(incident.member).toBeNull();
    expect(incident.book).toBeNull();
  });

  it('returns an empty list when there are no incidents', async () => {
    reports.findIncidents.mockResolvedValue([]);

    expect(await listIncidents({})).toEqual([]);
  });
});

describe('listMemberIncidents', () => {
  it('returns the incidents of an existing member', async () => {
    findById.mockResolvedValue({ _id: memberId });
    reports.findIncidents.mockResolvedValue([storedIncident()]);

    const incidents = await listMemberIncidents({ userId: memberId.toString(), type: 'worn_out' });

    expect(incidents).toHaveLength(1);
    expect(reports.findIncidents).toHaveBeenCalledWith({ type: 'worn_out', userId: memberId });
  });

  it('throws NotFoundError when the member does not exist', async () => {
    findById.mockResolvedValue(null);

    await expect(listMemberIncidents({ userId: memberId.toString() })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(reports.findIncidents).not.toHaveBeenCalled();
  });

  it('rejects an unknown type before looking up anything', async () => {
    await expect(
      listMemberIncidents({ userId: memberId.toString(), type: 'stolen' }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(findById).not.toHaveBeenCalled();
  });
});
