import { fileURLToPath } from 'node:url';

const administrationView = fileURLToPath(new URL('../views/administration.html', import.meta.url));

export function checkAdminAccess(_req, res) {
  res.json({ status: 'ok' });
}

export function showAdministration(_req, res) {
  res.set('Cache-Control', 'no-store').sendFile(administrationView);
}
