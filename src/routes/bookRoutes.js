import { Router } from 'express';
import { listBooks, showBook } from '../controllers/bookController.js';
import { borrowBook } from '../controllers/loanController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.get('/', requireAuth, listBooks);
router.get('/:bookId', requireAuth, showBook);
router.post('/:bookId/loans', requireAuth, borrowBook);

export default router;
