import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { errorHandler } from './middlewares/errorHandler';
import { agentsRouter } from './routes/agents';
import { authRouter } from './routes/auth';
import { branchesRouter } from './routes/branches';
import { businessRouter } from './routes/business';
import { clientsRouter } from './routes/clients';
import { dashboardRouter } from './routes/dashboard';
import { healthRouter } from './routes/health';
import { productsRouter } from './routes/products';
import { recepcionRouter, receptionScanRouter } from './routes/recepcion';
import type { ReceptionSheetReader } from './lib/recepcionVision';
import { quotesRouter } from './routes/quotes';
import { salesRouter } from './routes/sales';

import { uploadsRouter } from './routes/uploads';
import { tutorialsRouter } from './routes/tutorials';
import { platformRouter } from './routes/platform';
import { licenseRouter } from './routes/license';
import { createQuoteScanRouter } from './routes/quoteScan';
import type { QuoteImageReader } from './lib/quoteVision';
import { offlineSync } from './middlewares/offlineSync';

export function createApp(options: { quoteImageReader?: QuoteImageReader; receptionSheetReader?: ReceptionSheetReader } = {}) {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: config.corsOrigin, exposedHeaders: ['X-Lumis-Offline-Version', 'X-Lumis-Document-Version', 'X-Lumis-Operation-Replayed'] }));
  // La subida de comprobantes (ventas) y de logo/sello (negocio) viaja en
  // base64; esas ramas necesitan más margen que el resto de la API
  // (body-parser no re-parsea si ya se leyó el body).
  app.use('/api/sales', express.json({ limit: '12mb' }));
  app.use('/api/business', express.json({ limit: '12mb' }));
  app.use('/api/quotes/scan', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', offlineSync);

  app.use('/uploads', uploadsRouter);
  app.use('/health', healthRouter);
  app.use('/api/platform', platformRouter);
  app.use('/api/license', licenseRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/tutorials', tutorialsRouter);
  app.use('/api/agents', agentsRouter);
  app.use('/api/business', businessRouter);
  app.use('/api/branches', branchesRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/recepcion/scan', receptionScanRouter(options.receptionSheetReader));
  app.use('/api/recepcion', recepcionRouter);
  app.use('/api/quotes/scan', createQuoteScanRouter(options.quoteImageReader));
  app.use('/api/quotes', quotesRouter);
  app.use('/api/sales', salesRouter);

  app.use(errorHandler);

  return app;
}
