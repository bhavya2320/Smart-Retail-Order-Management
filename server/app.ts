import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createApiRouter, ensureSeededDatabase } from './api.ts';
import { db } from './db.ts';

export function createExpressApp() {
  ensureSeededDatabase();

  const app = express();
  app.set('trust proxy', 1);

  // With MongoDB, pull the latest shared state before each request so every
  // instance reads writes committed by the others. No-op for the JSON ledger.
  app.use((_req, _res, next) => {
    db.sync().then(
      () => next(),
      (err) => next(err)
    );
  });

  // Secure HTTP headers (allow iframe embedding for AI Studio preview)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // Strict CORS configuration (no wildcard on credentialed endpoints)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (process.env.APP_URL) {
    allowedOrigins.push(process.env.APP_URL.trim());
  }

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (
          allowedOrigins.includes(origin) ||
          origin.endsWith('.run.app') ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Requested-With'],
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    })
  );

  // Payload size caps (image uploads validate strictly at 2MB binary -> ~2.7MB base64)
  app.use(express.json({ limit: '4mb' }));

  // Rate limiting on auth endpoints
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 80,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please retry shortly.' } },
  });
  app.use('/api/v1/auth/login', authLimiter);
  app.use('/api/v1/auth/register', authLimiter);

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 600,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });
  app.use('/api/v1', apiLimiter);

  app.use('/api/v1', createApiRouter());

  return app;
}
