import { Router } from 'express';
import { listBooks, showBook } from '../controllers/bookController.js';
import { borrowBook } from '../controllers/loanController.js';
import { sendPing } from '../controllers/pingController.js';
import { createBookReport } from '../controllers/reportController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.get('/', requireAuth, listBooks);
router.get('/:bookId', requireAuth, showBook);
router.post('/:bookId/loans', requireAuth, borrowBook);
router.post('/:bookId/pings', requireAuth, sendPing);
router.post('/:bookId/reports', requireAuth, createBookReport);

export default router;
