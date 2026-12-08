import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { createSessionMiddleware } from './config/session.js';
import adminRoutes from './routes/adminRoutes.js';
import authRoutes, { createPasswordResetRouter } from './routes/authRoutes.js';
import bookLookupRoutes from './routes/bookLookupRoutes.js';
import bookRoutes from './routes/bookRoutes.js';
import donationRoutes from './routes/donationRoutes.js';
import health from './routes/health.js';
import loanRoutes from './routes/loanRoutes.js';
import meRoutes from './routes/meRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import shelfRoutes from './routes/shelfRoutes.js';
import volunteerRoutes from './routes/volunteerRoutes.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createDummyMailer } from './services/dummyMailer.js';
import { createPasswordResetService } from './services/passwordResetService.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({
  connection,
  sessionSecret,
  secureCookies = false,
  trustProxy = false,
  mailer = createDummyMailer(),
  passwordResetOrigin = 'http://localhost:3000',
} = {}) {
  const app = express();
  app.set('trust proxy', trustProxy);

  app.use(cors());
  app.use(express.json());
  app.use(express.static(publicDir, { extensions: ['html'] }));
  app.use('/api/health', health);
  if (connection) {
    app.use(createSessionMiddleware(connection, sessionSecret, secureCookies));
    app.use('/api/auth', authRoutes);
    app.use('/api/notifications', notificationRoutes);
    app.use('/frivillig', volunteerRoutes);
    const passwordReset = createPasswordResetService({ mailer, origin: passwordResetOrigin });
    app.use('/api/auth', createPasswordResetRouter(passwordReset));
    app.use('/api/books', bookRoutes);
    app.use('/api/loans', loanRoutes);
    app.use('/api/book-lookup', bookLookupRoutes);
    app.use('/api/donations', donationRoutes);
    app.use('/api/shelves', shelfRoutes);
    app.use('/api/reports', reportRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/me', meRoutes);
  }
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export default createApp();
