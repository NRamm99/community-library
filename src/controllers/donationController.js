import { createDonation as create } from '../services/donationService.js';

export async function createDonation(req, res) {
  const donation = await create({ input: req.body, donorId: req.user.id });
  res.status(201).json(donation);
}
