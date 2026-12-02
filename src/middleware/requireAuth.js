import { getCurrentUser } from '../services/authService.js';

export async function requireAuth(req, _res, next) {
  req.user = await getCurrentUser(req.session?.userId, req.session?.sessionVersion);
  next();
}
