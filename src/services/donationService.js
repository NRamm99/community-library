import mongoose from 'mongoose';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { create as createBook } from '../repositories/bookRepository.js';
import {
  create,
  existsById,
  findByIdWithDonorName,
  findPending,
  markApproved,
  markRejected,
  updatePending,
  withDonationTransaction,
} from '../repositories/donationRepository.js';
import { findById as findShelfById } from '../repositories/shelfRepository.js';
import { ageGroups, bookTypes, genres } from './bookOptions.js';
import { closeDonationNotification, notifyDonation } from './notificationService.js';

// In the same order as the form, so the error message lists the fields the way they are shown.
const requiredFields = ['title', 'author', 'genre', 'type', 'ageGroup'];
const optionalFields = ['publicationYear', 'description', 'coverUrl'];
const allowedValues = { genre: genres, type: bookTypes, ageGroup: ageGroups };
const maxLengths = { title: 200, author: 200, description: 2000, coverUrl: 500 };

function isMissing(value) {
  return value === undefined || value === null || (typeof value === 'string' && !value.trim());
}

function checkLength(field, text) {
  if (text.length > maxLengths[field]) {
    throw new ValidationError(`${field} must not exceed ${maxLengths[field]} characters`);
  }
  return text;
}

// Every required field is checked before anything is thrown, so one message can name them all.
function readRequiredFields(input, fieldNames = requiredFields) {
  for (const field of fieldNames) {
    if (!isMissing(input[field]) && typeof input[field] !== 'string') {
      throw new ValidationError(`${field} must be text`);
    }
  }
  const missing = fieldNames.filter((field) => isMissing(input[field]));
  if (missing.length > 0) {
    throw new ValidationError(`Missing required fields: ${missing.join(', ')}`);
  }

  const fields = {};
  for (const field of fieldNames) {
    const value = input[field].trim();
    if (allowedValues[field] && !allowedValues[field].includes(value)) {
      throw new ValidationError(`Unknown ${field}`);
    }
    fields[field] = maxLengths[field] ? checkLength(field, value) : value;
  }
  return fields;
}

function readOptionalText(input, field) {
  const value = input[field];
  if (isMissing(value)) return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text`);
  return checkLength(field, value.trim());
}

function readCoverUrl(input) {
  const coverUrl = readOptionalText(input, 'coverUrl');
  if (coverUrl === null) return null;
  const isWebAddress =
    URL.canParse(coverUrl) && ['http:', 'https:'].includes(new URL(coverUrl).protocol);
  if (!isWebAddress) throw new ValidationError('coverUrl must be an http or https URL');
  return coverUrl;
}

function readPublicationYear(input) {
  const year = input.publicationYear;
  if (year === undefined || year === null) return null;
  if (!Number.isInteger(year) || year < 1) {
    throw new ValidationError('publicationYear must be a whole year');
  }
  if (year > new Date().getFullYear()) {
    throw new ValidationError('publicationYear must not be in the future');
  }
  return year;
}

function publicDonation(donation) {
  return {
    id: donation._id.toString(),
    title: donation.title,
    author: donation.author,
    genre: donation.genre,
    type: donation.type,
    ageGroup: donation.ageGroup,
    publicationYear: donation.publicationYear ?? null,
    description: donation.description ?? null,
    coverUrl: donation.coverUrl ?? null,
    status: donation.status,
    createdAt: donation.createdAt,
  };
}

// Only the known book fields are read, so a request can never set the status or the donor.
export async function createDonation({ input, donorId }, { session } = {}) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError('Invalid donation data');
  }
  const donation = await create(
    {
      ...readRequiredFields(input),
      publicationYear: readPublicationYear(input),
      description: readOptionalText(input, 'description'),
      coverUrl: readCoverUrl(input),
      donor: donorId,
    },
    { session },
  );
  return publicDonation(donation);
}

export function submitDonation(input) {
  return withDonationTransaction(async (session) => {
    const donation = await createDonation(input, { session });
    await notifyDonation(donation, { session });
    return donation;
  });
}

export async function listPendingDonations() {
  const donations = await findPending();
  return donations.map(({ _id, title, author, status, createdAt }) => ({
    id: _id.toString(),
    title,
    author,
    status,
    createdAt,
  }));
}

export async function getDonationDetails(donationId) {
  if (!mongoose.isObjectIdOrHexString(donationId)) throw new ValidationError('Invalid donation id');
  const donation = await findByIdWithDonorName(donationId);
  if (!donation) throw new NotFoundError('Donation not found');
  return adminDonation(donation);
}

function adminDonation(donation) {
  return {
    ...publicDonation(donation),
    donor: donation.donor ? { name: donation.donor.name } : null,
  };
}

export async function editDonation({ donationId, input }) {
  if (!mongoose.isObjectIdOrHexString(donationId)) throw new ValidationError('Invalid donation id');
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError('Invalid donation data');
  }
  const fields = Object.keys(input);
  if (fields.length === 0) throw new ValidationError('Provide at least one donation field');
  if (fields.some((field) => !requiredFields.includes(field) && !optionalFields.includes(field))) {
    throw new ValidationError('Only editable donation fields may be changed');
  }

  const changes = readRequiredFields(
    input,
    fields.filter((field) => requiredFields.includes(field)),
  );
  if (fields.includes('publicationYear')) changes.publicationYear = readPublicationYear(input);
  if (fields.includes('description')) changes.description = readOptionalText(input, 'description');
  if (fields.includes('coverUrl')) changes.coverUrl = readCoverUrl(input);

  const donation = await updatePending(donationId, changes);
  if (donation) return adminDonation(donation);
  if (await existsById(donationId)) throw new ConflictError('Donation already processed');
  throw new NotFoundError('Donation not found');
}

function donatedBook(
  { title, author, genre, type, ageGroup, publicationYear, description, coverUrl },
  shelfId,
) {
  const fields = {
    title,
    author,
    genre,
    type,
    ageGroup,
    description,
    coverUrl,
    shelfId,
    status: 'available',
  };
  if (publicationYear != null) fields.publicationYear = publicationYear;
  return fields;
}

export async function approveDonation({ donationId, input }) {
  const shelfId = input?.shelfId;
  if (!mongoose.isObjectIdOrHexString(donationId)) throw new ValidationError('Invalid donation id');
  if (!mongoose.isObjectIdOrHexString(shelfId)) throw new ValidationError('Invalid shelf id');

  return withDonationTransaction(async (session) => {
    const shelf = await findShelfById(shelfId, { session });
    if (!shelf) throw new ValidationError('Shelf not found');

    const donation = await markApproved(donationId, { session });
    if (!donation) {
      if (await existsById(donationId, { session })) {
        throw new ConflictError('Donation already processed');
      }
      throw new NotFoundError('Donation not found');
    }

    const book = await createBook(donatedBook(donation, shelf._id), { session });
    await closeDonationNotification(donationId, { session });
    return { id: donation._id.toString(), status: donation.status, bookId: book._id.toString() };
  });
}

// ASSUMPTION: rejecting closes the admin's "new donation" task, just like approving does.
export async function rejectDonation({ donationId }) {
  if (!mongoose.isObjectIdOrHexString(donationId)) throw new ValidationError('Invalid donation id');

  return withDonationTransaction(async (session) => {
    const donation = await markRejected(donationId, { session });
    if (!donation) {
      if (await existsById(donationId, { session })) {
        throw new ConflictError('Donation already processed');
      }
      throw new NotFoundError('Donation not found');
    }

    await closeDonationNotification(donationId, { session });
    return { id: donation._id.toString(), status: donation.status };
  });
}
