import { Router } from 'express';
import { returnLoan } from '../controllers/loanController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.post('/:loanId/return', requireAuth, returnLoan);

export default router;
