import * as notificationService from '../services/notificationService.js';

export async function list(req, res) {
  const notifications = await notificationService.list({
    role: req.user.role,
    status: req.query.status,
  });
  res.set('Cache-Control', 'no-store').status(200).json(notifications);
}

export async function markHandled(req, res) {
  const notification = await notificationService.markHandled({
    role: req.user.role,
    id: req.params.id,
  });
  res.set('Cache-Control', 'no-store').status(200).json(notification);
}
