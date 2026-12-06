import mongoose from 'mongoose';
import { ValidationError } from '../errors/index.js';
import { Donation } from '../models/donation.js';

export async function create(fields) {
  try {
    const donation = await Donation.create(fields);
    return donation.toObject();
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      throw new ValidationError('Invalid donation data');
    }
    throw error;
  }
}

export async function findPending() {
  return Donation.find({ status: 'pending' }, 'title author status createdAt')
    .sort({ createdAt: -1, _id: -1 })
    .lean();
}

export async function findByIdWithDonorName(id) {
  return Donation.findById(id).populate('donor', 'name -_id').lean();
}
