import { Router } from 'express';
import { listBooks, showBook } from '../controllers/bookController.js';
import { borrowBook } from '../controllers/loanController.js';
import { sendPing } from '../controllers/pingController.js';
import { createBookReport } from '../controllers/reportController.js';
import { reshelve } from '../controllers/reshelveController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.get('/', requireAuth, listBooks);
router.get('/:bookId', requireAuth, showBook);
router.post('/:bookId/loans', requireAuth, borrowBook);
router.post('/:bookId/pings', requireAuth, sendPing);
router.post('/:bookId/reports', requireAuth, createBookReport);
router.patch('/:bookId/reshelve', requireAuth, requireRole('volunteer'), reshelve);

export default router;
