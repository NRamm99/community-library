import { Router } from 'express';
import { showVolunteerTasks } from '../controllers/notificationController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.get('/', requireAuth, requireRole('volunteer'), showVolunteerTasks);

export default router;
