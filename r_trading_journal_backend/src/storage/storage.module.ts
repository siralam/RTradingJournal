import { Module } from '@nestjs/common';
import { SupportUploadsStorageService } from './support-uploads-storage.service';

/**
 * Not @Global: this owns ONE bucket for ONE feature, so the modules
 * that need it import it explicitly rather than it being ambient everywhere.
 */
@Module({
  providers: [SupportUploadsStorageService],
  exports: [SupportUploadsStorageService],
})
export class StorageModule {}
