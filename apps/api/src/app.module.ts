import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseService } from './common/database/database.service';
import { RedisService } from './common/redis/redis.service';
import { CsrfOriginGuard } from './common/guards/auth.guard';
import { NotificationService } from './modules/notification.service';
import { AuthController, AuthService } from './modules/auth.module';
import { CatalogController, CatalogService } from './modules/catalog.module';
import { DistanceService, PricingController, PricingService } from './modules/pricing.module';
import { BookingController, BookingService } from './modules/booking.module';
import { KycController, KycService, SandboxKycAdapter } from './modules/kyc.module';
import { ContractController, ContractService } from './modules/contract.module';
import { PaymentController, PaymentService } from './modules/payment.module';
import { WarehouseController, WarehouseService } from './modules/warehouse.module';
import { MarketingController, MarketingService } from './modules/marketing.module';
import { AdminController, AdminService } from './modules/admin.module';

@Module({
  controllers: [
    AuthController,
    CatalogController,
    PricingController,
    BookingController,
    KycController,
    ContractController,
    PaymentController,
    WarehouseController,
    MarketingController,
    AdminController,
  ],
  providers: [
    DatabaseService,
    RedisService,
    NotificationService,
    AuthService,
    CatalogService,
    DistanceService,
    PricingService,
    BookingService,
    SandboxKycAdapter,
    KycService,
    ContractService,
    PaymentService,
    WarehouseService,
    MarketingService,
    AdminService,
    {
      provide: APP_GUARD,
      useClass: CsrfOriginGuard,
    },
  ],
})
export class AppModule {}
