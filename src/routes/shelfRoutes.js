import { Router } from 'express';
import { list } from '../controllers/shelfController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.get('/', requireAuth, requireRole('admin'), list);

export default router;
