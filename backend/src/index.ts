import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { initDB, closeDB } from './db/database';
import { protectErrorResponses } from './middleware/errorResponses';

import authRoutes from './routes/auth';
import studentRoutes from './routes/students';
import adminRoutes from './routes/admins';
import ownerRoutes from './routes/owner';
import tutorRoutes from './routes/tutors';
import judgeRoutes from './routes/judges';
import categoryRoutes from './routes/categories';
import eventRoutes from './routes/events';
import registrationRoutes from './routes/registrations';
import scoreRoutes from './routes/scores';
import resultRoutes from './routes/results';
import pointRoutes from './routes/points';
import certificateRoutes from './routes/certificates';
import dashboardRoutes from './routes/dashboard';
import reportRoutes from './routes/reports';
import auditRoutes from './routes/audit';
import settingsRoutes from './routes/settings';
import groupRegistrationRoutes from './routes/group-registrations';
import teamRoutes from './routes/teams';
import tournamentRoutes from './routes/tournaments';
import notificationRoutes from './routes/notifications';
import calendarRoutes from './routes/calendar';
import relayRoutes from './routes/relay';

const app = express();
const PORT = Number(process.env.PORT || 3001);
app.disable('x-powered-by');
app.set('trust proxy', 1);

const configuredOrigins = process.env.APP_ORIGINS;
if (process.env.NODE_ENV === 'production' && !configuredOrigins?.trim()) {
  throw new Error('APP_ORIGINS must be configured in production');
}
const allowedOrigins = (configuredOrigins || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);
if (allowedOrigins.length === 0) throw new Error('APP_ORIGINS must contain at least one valid origin');

app.use(
  cors({
    origin(origin, callback) {
      const normalized = origin ? origin.replace(/\/+$/, '') : origin;
      if (!normalized || allowedOrigins.includes(normalized)) return callback(null, true);
      return callback(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-File-Name', 'X-File-Type'],
  })
);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // This service serves JSON/API responses only; disallow browser execution and embedding.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(express.json({ limit: '1mb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '32kb', parameterLimit: 100 }));
app.use('/api', protectErrorResponses);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests; try again later' },
  })
);

// Lazy thenable preserves `dbReady` Promise compatibility without triggering database queries
// on CommonJS `require()` OR Node ESM `import()` (which eagerly reads CJS getter exports).
export const dbReady: Promise<void> = {
  then<TResult1 = void, TResult2 = never>(
    onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return initDB().then(onfulfilled, onrejected);
  },
  catch<TResult = never>(
    onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null
  ): Promise<void | TResult> {
    return initDB().catch(onrejected);
  },
  finally(onfinally?: (() => void) | null): Promise<void> {
    return initDB().finally(onfinally);
  },
  [Symbol.toStringTag]: 'Promise',
};

app.get('/', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'TalentX API', health: '/health' });
});

app.get('/robots.txt', (_req: Request, res: Response) => {
  res.type('text/plain; charset=utf-8').send(
    [
      'User-agent: *',
      'Allow: /login',
      'Allow: /verify-certificate',
      'Disallow: /api/',
      'Disallow: /admin/',
      'Disallow: /superadmin/',
      'Disallow: /owner/',
      'Disallow: /judge/',
      'Disallow: /tutor/',
      'Disallow: /student/',
      'Sitemap: /sitemap.xml',
    ].join('\n')
  );
});

app.get('/sitemap.xml', (req: Request, res: Response) => {
  const host = req.get('host');
  if (!host || !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host)) {
    return res.status(400).send('Invalid host');
  }
  const proto = req.protocol === 'http' ? 'http' : 'https';
  const baseUrl = `${proto}://${host}`;
  const urls = ['/login', '/tutor/login', '/verify-certificate'];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${baseUrl}${u}</loc><changefreq>weekly</changefreq></url>`),
    '</urlset>',
  ].join('\n');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(xml);
});

app.get(['/health', '/api/health'], async (_req: Request, res: Response) => {
  try {
    await initDB();
    const { prisma } = await import('./db/database');
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', database: 'connected', uptime: Math.round(process.uptime()) });
  } catch {
    res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

app.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await initDB();
    next();
  } catch (err) {
    next(err);
  }
});

app.use(
  '/api/auth/login',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many login attempts; try again later' },
  })
);
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many password change attempts; try again later' },
});
app.use('/api/auth/change-password', passwordChangeLimiter);
app.use('/api/auth/account/password', passwordChangeLimiter);
app.use(
  '/api/certificates/verify',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many verification attempts; try again later' },
  })
);
app.use('/api/auth/register', rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, message: { error: 'Too many registrations; try again later' } }));
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/admins', adminRoutes);
app.use('/api/owner', ownerRoutes);
app.use('/api/tutors', tutorRoutes);
app.use('/api/judges', judgeRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/registrations', registrationRoutes);
app.use('/api/scores', scoreRoutes);
app.use('/api/results', resultRoutes);
app.use('/api/points', pointRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/group-registrations', groupRegistrationRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/tournaments', tournamentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/relay', relayRoutes);

app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (process.env.NODE_ENV !== 'production') console.error('Request failed', err?.name || 'Error');
  if (err?.message === 'Origin not allowed by CORS') return res.status(403).json({ error: 'Origin not allowed' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large' });
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) return res.status(400).json({ error: 'Malformed JSON request body' });
  res.status(500).json({ error: 'Internal server error' });
});

export { app };

if (require.main === module) {
  initDB()
    .then(() => {
      const server = app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
        console.log(`🚀 Server listening on port ${PORT}`);
      });

      const shutdown = async () => {
        server.close(async () => {
          await closeDB();
          process.exit(0);
        });
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to initialize PostgreSQL database', err instanceof Error ? err.name : 'Error');
      process.exit(1);
    });
}

export default app;
