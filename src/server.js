import 'dotenv/config';
import { createApp } from './app.js';
import { connectMongo } from './config/db.js';
import { ConflictError, ValidationError } from './errors/index.js';
import { seedGlobalAdmin } from './services/globalAdminService.js';
import { seedDefaultShelves } from './services/shelfSeedService.js';

const port = process.env.PORT || 3000;
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret?.trim()) throw new Error('SESSION_SECRET is not set');

const connection = await connectMongo();
try {
  await seedGlobalAdmin();
  await seedDefaultShelves();
  const app = createApp({
    connection,
    sessionSecret,
    secureCookies: process.env.NODE_ENV === 'production',
    trustProxy: process.env.TRUST_PROXY === '1' ? 1 : false,
  });
  app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
} catch (error) {
  await connection.close();
  const message =
    error instanceof ValidationError || error instanceof ConflictError
      ? error.message
      : 'Could not start the server';
  console.error(message);
  process.exitCode = 1;
}
