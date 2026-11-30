import 'dotenv/config';
import app from './app.js';
import { connectMongo } from './config/db.js';
import { ConflictError, ValidationError } from './errors/index.js';
import { seedGlobalAdmin } from './services/globalAdminService.js';
import { seedDefaultShelves } from './services/shelfSeedService.js';

const port = process.env.PORT || 3000;

const connection = await connectMongo();
try {
  await seedGlobalAdmin();
  await seedDefaultShelves();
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
