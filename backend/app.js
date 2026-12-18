import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import morgan from 'morgan';

import authRoutes from './routes/authRoutes.js';
import platformRoutes from './routes/platformRoutes.js';
import userRoutes from './routes/userRoutes.js';
import departmentRoutes from './routes/departmentRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import assistantRoutes from './routes/assistantRoutes.js';
import { notFound, errorHandler } from './middleware/errorMiddleware.js';
import auditRoutes from './routes/auditRoutes.js';
import demoRoutes from './routes/demoRoutes.js';

const app = express();

// Behind Vercel and Render, the real visitor address is in a header.
// TRUST_PROXY_HOPS says how many addresses from the right to skip.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);
}

app.use(helmet());
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev')); // no request log while testing
app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  res.json({ status: 'WorkNest API is running' });
});

app.use('/api', apiLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/platform', platformRoutes);
app.use('/api/users', userRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/demo', demoRoutes);
app.use('/api/assistant', assistantRoutes);
// These two must stay at the very end
app.use(notFound);
app.use(errorHandler);

export default app;