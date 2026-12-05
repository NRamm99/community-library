import { fileURLToPath } from 'node:url';
import { changeMemberRole, getMemberDetails, listMembers } from '../services/memberService.js';

const administrationView = fileURLToPath(new URL('../views/administration.html', import.meta.url));

export function checkAdminAccess(_req, res) {
  res.json({ status: 'ok' });
}

export function showAdministration(_req, res) {
  res.set('Cache-Control', 'no-store').sendFile(administrationView);
}

export async function listUsers(_req, res) {
  const members = await listMembers();
  res.set('Cache-Control', 'no-store').status(200).json(members);
}

export async function showUser(req, res) {
  const member = await getMemberDetails(req.params.userId);
  res.set('Cache-Control', 'no-store').status(200).json(member);
}

export async function changeRole(req, res) {
  const member = await changeMemberRole({
    userId: req.params.userId,
    role: req.body?.role,
    actorId: req.user.id,
  });
  res.set('Cache-Control', 'no-store').status(200).json(member);
}
