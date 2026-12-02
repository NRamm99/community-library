import { once } from 'node:events';
import express from 'express';
import { notFound } from '../middleware/notFound.js';

const host = '127.0.0.1';

export async function startDevMailbox({ mailer, env = process.env }) {
  if (env.NODE_ENV !== 'development' || env.DEV_MAILBOX !== '1') return;

  const port = Number(env.DEV_MAILBOX_PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid dev mailbox port');
  }

  const app = express();
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/dev/mail/latest', (req, res, next) => {
    if (req.get('host') !== `${host}:${server.address().port}`) return next();
    const message = mailer.latest();
    if (!message) return next();
    res.json(message);
  });
  app.use(notFound);

  const server = app.listen(port, host);
  await once(server, 'listening');
  return server;
}
