import { fileURLToPath } from 'node:url';
import * as notificationService from '../services/notificationService.js';

const volunteerTasksView = fileURLToPath(new URL('../views/volunteerTasks.html', import.meta.url));

export function showVolunteerTasks(_req, res) {
  res.set('Cache-Control', 'no-store').sendFile(volunteerTasksView);
}

export async function list(req, res) {
  const notifications = await notificationService.list({
    role: req.user.role,
    status: req.query.status,
    view: req.query.view,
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
