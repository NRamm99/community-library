import 'dotenv/config';
import app from './app.js';
import { connectMongo } from './config/db.js';

const port = process.env.PORT || 3000;

await connectMongo();
app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
