import { Router } from 'express';
import { returnLoan } from '../controllers/loanController.js';
import { createLoanReport } from '../controllers/reportController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.post('/:loanId/return', requireAuth, returnLoan);
router.post('/:loanId/reports', requireAuth, createLoanReport);

export default router;
