import { Router } from 'express';
import { listBooks } from '../controllers/bookController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.get('/', requireAuth, listBooks);

export default router;
