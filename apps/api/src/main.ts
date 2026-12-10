import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { accessLogMiddleware } from './common/access-log';
import { MonitorService } from './common/monitor';
import { config } from './config';

async function bootstrap() {
  const c = config();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(helmet());
  app.use(accessLogMiddleware());
  app.use(app.get(MonitorService).middleware());
  app.useBodyParser('json', { limit: '1mb' });
  // The API only takes JSON and plain query strings, so the simple parsers are enough (and avoid the `qs` library).
  app.useBodyParser('urlencoded', { extended: false, limit: '100kb' });
  app.set('query parser', 'simple');
  // Only the gym's own website may call the API from a browser.
  app.enableCors({
    origin: c.WEB_ORIGINS.split(',').map((o) => o.trim()),
    allowedHeaders: ['authorization', 'content-type'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  // Which proxies in front of the API may tell us the visitor's real IP (it drives the rate limits).
  // Set TRUST_PROXY to the number of proxy hops, e.g. 1 on Render or Cloud Run.
  const hops = Number(c.TRUST_PROXY);
  app.set('trust proxy', Number.isInteger(hops) ? hops : c.TRUST_PROXY);
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  await app.listen(c.PORT, '0.0.0.0');
  Logger.log(`Arrow Fitness API listening on :${c.PORT}`, 'Bootstrap');
}

bootstrap();
