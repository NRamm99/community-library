import { Router } from 'express';
import {
  approvePendingDonation,
  changeRole,
  checkAdminAccess,
  editBook,
  listBooks,
  listDonations,
  listLoans,
  listLoansForFollowUp,
  listLost,
  listMemberReports,
  listReports,
  listUsers,
  rejectPendingDonation,
  showAdministration,
  showDonation,
  showLoan,
  showUser,
  updateDonation,
} from '../controllers/adminController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));
router.get('/', checkAdminAccess);
router.get('/administration', showAdministration);
router.get('/users', listUsers);
router.get('/users/:userId', showUser);
router.get('/users/:userId/reports', listMemberReports);
router.get('/reports', listReports);
router.get('/donations', listDonations);
router.get('/donations/:donationId', showDonation);
router.patch('/donations/:donationId', updateDonation);
router.patch('/donations/:donationId/approve', approvePendingDonation);
router.patch('/donations/:donationId/reject', rejectPendingDonation);
router.get('/loans', listLoans);
// Must come before /loans/:loanId, or "follow-up" would be read as a loan id.
router.get('/loans/follow-up', listLoansForFollowUp);
router.get('/loans/:loanId', showLoan);
router.get('/books', listBooks);
router.get('/books/lost', listLost);
router.patch('/books/:bookId', editBook);
router.patch('/users/:userId/role', changeRole);

export default router;
