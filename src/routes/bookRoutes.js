import { Router } from 'express';
import { listBooks, showBook } from '../controllers/bookController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.get('/', requireAuth, listBooks);
router.get('/:bookId', requireAuth, showBook);

export default router;
