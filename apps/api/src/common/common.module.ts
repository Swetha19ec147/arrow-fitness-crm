import { Global, Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { MonitorService } from './monitor';
import { RedisService } from './services';

@Global()
@Module({
  providers: [DbService, RedisService, MonitorService],
  exports: [DbService, RedisService, MonitorService],
})
export class CommonModule {}
