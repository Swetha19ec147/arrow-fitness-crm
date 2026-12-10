import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { config } from './config';
import { JobsService } from './jobs/jobs.service';

@Module({ imports: [CommonModule], providers: [JobsService] })
class WorkerModule {}

async function bootstrap() {
  config();
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log('Arrow Fitness worker running', 'Worker');
}

bootstrap();
