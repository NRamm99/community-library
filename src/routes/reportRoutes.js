import { Router } from 'express';
import { resolveBookReport } from '../controllers/reportController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.patch('/:reportId/resolve', requireAuth, requireRole('volunteer'), resolveBookReport);

export default router;
