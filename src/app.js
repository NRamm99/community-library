import express from 'express';
import cors from 'cors';
import { createSessionMiddleware } from './config/session.js';
import authRoutes from './routes/authRoutes.js';
import health from './routes/health.js';
import notificationRoutes from './routes/notificationRoutes.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';

export function createApp({
  connection,
  sessionSecret,
  secureCookies = false,
  trustProxy = false,
} = {}) {
  const app = express();
  app.set('trust proxy', trustProxy);

  app.use(cors());
  app.use(express.json());
  app.use('/api/health', health);
  if (connection) {
    app.use(createSessionMiddleware(connection, sessionSecret, secureCookies));
    app.use('/api/auth', authRoutes);
    app.use('/api/notifications', notificationRoutes);
  }
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export default createApp();
