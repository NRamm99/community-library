import { Router } from 'express';
import { list, markHandled } from '../controllers/notificationController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
const requireStaff = requireRole('volunteer');

router.get('/', requireAuth, requireStaff, list);
router.patch('/:id/handled', requireAuth, requireStaff, markHandled);

export default router;
