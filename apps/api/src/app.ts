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
import type { AssistantChatReader } from './lib/assistantChat';
import { createAssistantRouter } from './routes/assistant';
import { productsRouter } from './routes/products';
import { recepcionRouter, receptionScanRouter } from './routes/recepcion';
import { receptionModuleRouter } from './routes/receptionModule';
import { supplierCatalogRouter } from './routes/supplierCatalog';
import { createSupplierCatalogScanRouter } from './routes/supplierCatalogScan';
import { readAssistantImportPage } from './lib/assistantImportVision';
import { productMediaRouter } from './routes/productMedia';
import { createVoiceRouter } from './routes/voice';
import type { VoiceTranscriber } from './lib/voiceTranscription';
import type { SupplierCatalogImageReader } from './lib/supplierCatalogVision';
import { createReceptionModuleScanRouter } from './routes/receptionModuleScan';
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
import { requestShapeLimits } from './middlewares/requestShapeLimits';

export function createApp(options: { quoteImageReader?: QuoteImageReader; receptionSheetReader?: ReceptionSheetReader; supplierCatalogImageReader?: SupplierCatalogImageReader; assistantChatReader?: AssistantChatReader; voiceTranscriber?: VoiceTranscriber } = {}) {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: config.corsOrigin, exposedHeaders: ['X-Lumis-Offline-Version', 'X-Lumis-Document-Version', 'X-Lumis-Operation-Replayed'] }));
  // La subida de comprobantes (ventas) y de logo/sello (negocio) viaja en
  // base64; esas ramas necesitan más margen que el resto de la API
  // (body-parser no re-parsea si ya se leyó el body).
  app.use('/api/sales', express.json({ limit: '12mb' }));
  app.use('/api/business', express.json({ limit: '12mb' }));
  app.use('/api/quotes/scan', express.json({ limit: '12mb' }));
  app.use('/api/catalog', express.json({ limit: '6mb' }));
  app.use('/api/assistant/catalog-scan', express.json({ limit: '3mb' }));
  app.use('/api/assistant/import-scan', express.json({ limit: '3mb' }));
  app.use('/api/assistant/imports', express.json({ limit: '6mb' }));
  app.use('/api/voice', express.json({ limit: '2mb' }));
  app.use(['/api/modules/recepcion/catalog/sync', '/api/recepcion/catalog/sync'], express.json({ limit: '5mb' }));
  app.use(['/api/assistant/chat', '/api/assistant/product-sheet', '/api/modules/recepcion/scan'], express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', requestShapeLimits);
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
  app.use('/api/product-media', productMediaRouter);
  app.use('/api/voice', createVoiceRouter(options.voiceTranscriber));
  app.use('/api/assistant/catalog-scan', createSupplierCatalogScanRouter(options.supplierCatalogImageReader, true));
  app.use('/api/assistant/import-scan', createSupplierCatalogScanRouter(options.supplierCatalogImageReader ?? readAssistantImportPage, true, true));
  app.use('/api/assistant', createAssistantRouter(options.receptionSheetReader, options.assistantChatReader));
  app.use('/api/catalog/scan', createSupplierCatalogScanRouter(options.supplierCatalogImageReader));
  app.use('/api/catalog', supplierCatalogRouter);
  app.use('/api/modules/recepcion/scan', createReceptionModuleScanRouter(options.receptionSheetReader));
  app.use('/api/modules/recepcion', receptionModuleRouter);
  app.use('/api/recepcion/scan', receptionScanRouter(options.receptionSheetReader));
  app.use('/api/recepcion', recepcionRouter);
  app.use('/api/quotes/scan', createQuoteScanRouter(options.quoteImageReader));
  app.use('/api/quotes', quotesRouter);
  app.use('/api/sales', salesRouter);

  app.use(errorHandler);

  return app;
}
