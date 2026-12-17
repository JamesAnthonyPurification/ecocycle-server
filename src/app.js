import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { notFound, errorHandler } from './middleware/error.js';
import publicRoutes from './routes/public.routes.js';
import categoryRoutes from './routes/category.routes.js';
import areaRoutes from './routes/area.routes.js';
import centerRoutes from './routes/center.routes.js';
import operatorRoutes from './routes/operator.routes.js';
import userRoutes from './routes/user.routes.js';
import requestRoutes from './routes/request.routes.js';
import paymentRoutes, { webhookRouter } from './routes/payment.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import statsRoutes from './routes/stats.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import aiRoutes from './routes/ai.routes.js';

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: env.CLIENT_URL.split(',').map((o) => o.trim()),
    credentials: true,
  })
);
if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'tiny' : 'dev'));

// Stripe webhook needs the raw body -> mount BEFORE express.json()
app.use('/api/payments/webhook', webhookRouter);
app.use(express.json({ limit: '1mb' }));

app.get('/', (_req, res) => res.json({ success: true, message: 'EcoCycle API is running', docs: '/api/health' }));
app.get('/api/health', (_req, res) => res.json({ success: true, status: 'ok', time: new Date().toISOString() }));

app.use('/api/public', publicRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/areas', areaRoutes);
app.use('/api/recycling-centers', centerRoutes);
app.use('/api/operators', operatorRoutes);
app.use('/api/users', userRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/ai', aiRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
