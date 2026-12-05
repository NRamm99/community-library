import { Router } from 'express';
import {
  changeRole,
  checkAdminAccess,
  editBook,
  listBooks,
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
router.get('/books', listBooks);
router.patch('/books/:bookId', editBook);
router.patch('/users/:userId/role', changeRole);

export default router;
