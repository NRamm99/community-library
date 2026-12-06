import { submitDonation } from '../services/donationService.js';

export async function createDonation(req, res) {
  const donation = await submitDonation({ input: req.body, donorId: req.user.id });
  res.status(201).json(donation);
}
