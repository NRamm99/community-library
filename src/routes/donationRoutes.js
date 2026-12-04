import { Router } from 'express';
import { createDonation } from '../controllers/donationController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.post('/', requireAuth, createDonation);

export default router;
