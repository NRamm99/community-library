import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors/index.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createLoan, prepareLoans } from '../src/repositories/loanRepository.js';
import { create as createUser } from '../src/repositories/userRepository.js';
import { createBookReport, createLoanReport } from '../src/services/reportService.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('report service with MongoDB', () => {
  const getConnection = useTestDatabase();
  let passwordHash;

  beforeAll(async () => {
    passwordHash = await hashPassword(randomUUID());
  });

  function collection(name) {
    return getConnection().db.collection(name);
  }

  function addUser() {
    return createUser({
      name: 'Test Member',
      email: `${randomUUID()}@example.test`,
      passwordHash,
      role: 'user',
    });
  }

  function addBook(status = 'available') {
    return createBook({
      title: 'Havet imellem os',
      author: 'Alma Beck',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      status,
    });
  }

  async function addLoan({ active = true } = {}) {
    const user = await addUser();
    const book = await addBook('on_loan');
    const loan = await createLoan({
      book: book._id,
      borrower: user._id,
      active,
      returnedAt: active ? null : new Date(),
    });
    return { book, user, loan };
  }

  function storedReports() {
    return collection('reports').find().sort({ _id: 1 }).toArray();
  }

  async function libraryState() {
    return {
      books: await collection('books').find().sort({ _id: 1 }).toArray(),
      loans: await collection('loans').find().sort({ _id: 1 }).toArray(),
    };
  }

  it.each(['lost_by_borrower', 'damaged_by_borrower', 'damaged_at_loan', 'worn_out'])(
    'persists a %s report with its real loan, book and reporting member',
    async (type) => {
      const { book, user, loan } = await addLoan();
      const before = await libraryState();

      const report = await createLoanReport({
        loanId: loan._id.toString(),
        userId: user._id.toString(),
        type,
        note: '  Omslaget er beskadiget.  ',
      });

      expect(report).toMatchObject({
        _id: expect.any(Types.ObjectId),
        type,
        bookId: book._id,
        loanId: loan._id,
        userId: user._id,
        note: 'Omslaget er beskadiget.',
        createdAt: expect.any(Date),
        closedAt: null,
        resolution: null,
      });
      expect(report.save).toBeUndefined();
      expect(await storedReports()).toEqual([report]);
      expect(await libraryState()).toEqual(before);
    },
  );

  it('creates a book report without a loan and normalizes a blank note to null', async () => {
    const book = await addBook();
    const user = await addUser();
    const before = await libraryState();

    const report = await createBookReport({
      bookId: book._id.toString(),
      userId: user._id.toString(),
      type: 'not_on_shelf',
      note: '  ',
    });

    expect(report).toMatchObject({
      _id: expect.any(Types.ObjectId),
      bookId: book._id,
      userId: user._id,
      type: 'not_on_shelf',
      note: null,
      createdAt: expect.any(Date),
      closedAt: null,
      resolution: null,
    });
    expect(report.loanId ?? null).toBeNull();
    expect(await storedReports()).toEqual([report]);
    expect(await libraryState()).toEqual(before);
  });

  it('stores a null note when the reporting member omits it', async () => {
    const { user, loan } = await addLoan();

    const report = await createLoanReport({
      loanId: loan._id.toString(),
      userId: user._id.toString(),
      type: 'damaged_at_loan',
    });

    expect(report.note).toBeNull();
    expect(await storedReports()).toEqual([report]);
  });

  it.each([true, false])(
    'hides another member’s loan without creating a report when active is %s',
    async (active) => {
      const { loan } = await addLoan({ active });
      const other = await addUser();
      const before = await libraryState();

      await expect(
        createLoanReport({
          loanId: loan._id.toString(),
          userId: other._id.toString(),
          type: 'damaged_by_borrower',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);

      expect(await storedReports()).toEqual([]);
      expect(await libraryState()).toEqual(before);
    },
  );

  it('rejects a closed loan owned by the reporting member without any writes', async () => {
    const { user, loan } = await addLoan({ active: false });
    const before = await libraryState();

    await expect(
      createLoanReport({
        loanId: loan._id.toString(),
        userId: user._id.toString(),
        type: 'lost_by_borrower',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(await storedReports()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('rejects an unknown loan without any writes', async () => {
    const user = await addUser();
    const before = await libraryState();

    await expect(
      createLoanReport({
        loanId: new Types.ObjectId().toString(),
        userId: user._id.toString(),
        type: 'damaged_by_borrower',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(await storedReports()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('rejects an unknown book without any writes', async () => {
    const user = await addUser();
    const before = await libraryState();

    await expect(
      createBookReport({
        bookId: new Types.ObjectId().toString(),
        userId: user._id.toString(),
        type: 'not_on_shelf',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(await storedReports()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('rejects an invalid report type before creating any document', async () => {
    const { user, loan } = await addLoan();
    const before = await libraryState();

    await expect(
      createLoanReport({
        loanId: loan._id.toString(),
        userId: user._id.toString(),
        type: 'unknown',
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(await storedReports()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('commits the first report and its caller’s book status update in one transaction', async () => {
    const book = await addBook();
    const user = await addUser();
    let report;

    await getConnection().transaction(async (session) => {
      report = await createBookReport(
        {
          bookId: book._id.toString(),
          userId: user._id.toString(),
          type: 'not_on_shelf',
        },
        { session },
      );
      await collection('books').updateOne(
        { _id: book._id },
        { $set: { status: 'reported_missing' } },
        { session },
      );
      expect(await collection('reports').findOne({ _id: report._id }, { session })).toEqual(report);
    });

    expect(await storedReports()).toEqual([report]);
    expect((await collection('books').findOne({ _id: book._id })).status).toBe('reported_missing');
  });

  it('rolls back both staged report and book changes when its caller fails', async () => {
    const book = await addBook();
    const user = await addUser();
    const before = await libraryState();
    const failure = new Error('Simulated status update failure');

    await expect(
      getConnection().transaction(async (session) => {
        const report = await createBookReport(
          {
            bookId: book._id.toString(),
            userId: user._id.toString(),
            type: 'not_on_shelf',
          },
          { session },
        );
        await collection('books').updateOne(
          { _id: book._id },
          { $set: { status: 'reported_missing' } },
          { session },
        );
        expect(await collection('reports').findOne({ _id: report._id }, { session })).toEqual(
          report,
        );
        expect((await collection('books').findOne({ _id: book._id }, { session })).status).toBe(
          'reported_missing',
        );
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(await storedReports()).toEqual([]);
    expect(await libraryState()).toEqual(before);
  });

  it('reads a newly staged loan through the caller’s transaction session', async () => {
    const book = await addBook('on_loan');
    const user = await addUser();
    await prepareLoans();
    let report;
    let loan;

    await getConnection().transaction(async (session) => {
      loan = await createLoan({ book: book._id, borrower: user._id }, { session });
      report = await createLoanReport(
        {
          loanId: loan._id.toString(),
          userId: user._id.toString(),
          type: 'damaged_by_borrower',
        },
        { session },
      );
      expect(await collection('reports').findOne({ _id: report._id }, { session })).toEqual(report);
    });

    expect(await storedReports()).toEqual([report]);
    expect(await collection('loans').findOne({ _id: loan._id })).toEqual(loan);
  });
});
