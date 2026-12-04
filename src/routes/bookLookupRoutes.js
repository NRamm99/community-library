import { Router } from 'express';
import { lookup } from '../controllers/bookLookupController.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
router.get('/', requireAuth, lookup);

export default router;
