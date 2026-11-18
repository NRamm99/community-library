import express from 'express';
import cors from 'cors';
import health from './routes/health.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();

app.use(cors());
app.use(express.json());
app.use('/api/health', health);
app.use(notFound);
app.use(errorHandler);

export default app;
