import { Router } from 'express';
import { checkAdminAccess, showAdministration } from '../controllers/adminController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));
router.get('/', checkAdminAccess);
router.get('/administration', showAdministration);

export default router;
