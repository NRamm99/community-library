import { Router } from 'express';
import { login, logout, me } from '../controllers/authController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { createPasswordResetController } from '../controllers/passwordResetController.js';

const router = Router();

router.post('/login', login);
router.post('/logout', requireAuth, logout);
router.get('/me', requireAuth, me);

export function createPasswordResetRouter(service) {
  const resetRouter = Router();
  const { forgotPassword, resetPassword } = createPasswordResetController(service);
  resetRouter.post('/forgot-password', forgotPassword);
  resetRouter.post('/reset-password', resetPassword);
  return resetRouter;
}

export default router;
