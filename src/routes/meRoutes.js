import { Router } from 'express';
import { listMyLoans } from '../controllers/loanController.js';
import { requireAuth } from '../middleware/requireAuth.js';

// Routes about the signed-in member. They only use the user in the session, never an id in the URL.
const router = Router();
router.get('/loans', requireAuth, listMyLoans);

export default router;
