import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Donation } from '../models/donation.js';

export async function create(fields, { session } = {}) {
  try {
    const donation = new Donation(fields);
    await donation.save({ session });
    return donation.toObject();
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      throw new ValidationError('Invalid donation data');
    }
    throw error;
  }
}

export function withDonationTransaction(work) {
  return Donation.db.transaction(work);
}

export async function findPending() {
  return Donation.find({ status: 'pending' }, 'title author status createdAt')
    .sort({ createdAt: -1, _id: -1 })
    .lean();
}

export async function findByIdWithDonorName(id) {
  return Donation.findById(id).populate('donor', 'name -_id').lean();
}

export async function updatePending(id, changes) {
  return Donation.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: changes },
    { returnDocument: 'after' },
  )
    .populate('donor', 'name -_id')
    .lean();
}

export async function markApproved(id, { session } = {}) {
  return Donation.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status: 'approved' } },
    { session, returnDocument: 'after' },
  ).lean();
}

export async function markRejected(id, { session } = {}) {
  return Donation.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status: 'rejected' } },
    { session, returnDocument: 'after' },
  ).lean();
}

export async function existsById(id, { session } = {}) {
  return Boolean(await Donation.exists({ _id: id }).session(session));
}
