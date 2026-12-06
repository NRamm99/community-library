import { Router } from 'express';
import {
  changeRole,
  checkAdminAccess,
  editBook,
  listBooks,
  listDonations,
  listUsers,
  showAdministration,
  showDonation,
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
router.get('/donations', listDonations);
router.get('/donations/:donationId', showDonation);
router.get('/books', listBooks);
router.patch('/books/:bookId', editBook);
router.patch('/users/:userId/role', changeRole);

export default router;
