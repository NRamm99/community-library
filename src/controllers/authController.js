import { promisify } from 'node:util';
import { sessionCookieName, sessionCookieOptions } from '../config/session.js';
import * as authService from '../services/authService.js';

export async function login(req, res) {
  const user = await authService.login(req.body);
  await promisify(req.session.regenerate).call(req.session);
  req.session.userId = user.id;
  await promisify(req.session.save).call(req.session);
  res.set('Cache-Control', 'no-store').status(200).json(user);
}

export async function logout(req, res) {
  const cookieOptions = sessionCookieOptions(req.session.cookie.secure);
  await promisify(req.session.destroy).call(req.session);
  res.clearCookie(sessionCookieName, cookieOptions).status(204).end();
}

export function me(req, res) {
  res.set('Cache-Control', 'no-store').status(200).json(req.user);
}
