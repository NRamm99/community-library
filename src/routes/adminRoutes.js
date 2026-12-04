import { Router } from 'express';
import {
  checkAdminAccess,
  listUsers,
  showAdministration,
  showUser,
} from '../controllers/adminController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));
router.get('/', checkAdminAccess);
router.get('/administration', showAdministration);
router.get('/users', listUsers);
router.get('/users/:userId', showUser);

export default router;
