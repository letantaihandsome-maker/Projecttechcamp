import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { Request } from 'express';
import { DatabaseService } from '../common/database/database.service';
import { AuthUser, JwtAuthGuard, RequirePermissions, RolesGuard } from '../common/guards/auth.guard';
import { encryptSensitiveField, randomTokenBase64Url } from '../common/security/crypto.util';

export interface KycProvider {
  verifyFull(input: {
    idNumber: string;
    fullName: string;
    frontImageUrl: string;
    backImageUrl: string;
    selfieUrl: string;
  }): Promise<{ faceScore: number; livenessPassed: boolean; providerRef: string }>;

  verifyFaceFast(input: {
    selfieUrl: string;
    referenceSelfieUrl: string;
  }): Promise<{ faceScore: number; livenessPassed: boolean; providerRef: string }>;
}

@Injectable()
export class SandboxKycAdapter implements KycProvider {
  async verifyFull(input: {
    idNumber: string;
    fullName: string;
    frontImageUrl: string;
    backImageUrl: string;
    selfieUrl: string;
  }) {
    // Deterministic sandbox simulation; rejects obvious test trigger keyword 'FAIL'
    const failTrigger = input.selfieUrl.toUpperCase().includes('FAIL');
    const reviewTrigger = input.selfieUrl.toUpperCase().includes('REVIEW');
    const faceScore = failTrigger ? 0.42 : reviewTrigger ? 0.74 : 0.94;
    return {
      faceScore,
      livenessPassed: !failTrigger,
      providerRef: `EKYC-SBX-${randomTokenBase64Url(6)}`,
    };
  }

  async verifyFaceFast(input: { selfieUrl: string; referenceSelfieUrl: string }) {
    const failTrigger = input.selfieUrl.toUpperCase().includes('FAIL');
    return {
      faceScore: failTrigger ? 0.45 : 0.93,
      livenessPassed: !failTrigger,
      providerRef: `EKYC-FAST-${randomTokenBase64Url(6)}`,
    };
  }
}

export class VerifyKycDto {
  @IsOptional()
  @IsString()
  orderCode?: string;

  @IsOptional()
  @IsString()
  idNumber?: string;

  @IsOptional()
  @IsString()
  ocrFullName?: string;

  @IsOptional()
  @IsString()
  frontImageUrl?: string;

  @IsOptional()
  @IsString()
  backImageUrl?: string;

  @IsString()
  selfieUrl: string;
}

export class ReviewKycDto {
  @IsIn(['VERIFIED', 'REJECTED'])
  decision: 'VERIFIED' | 'REJECTED';

  @IsOptional()
  @IsString()
  note?: string;
}

@Injectable()
export class KycService {
  private readonly threshold = Number(process.env.EKYC_MATCH_THRESHOLD || 0.82);

  constructor(
    private readonly db: DatabaseService,
    private readonly kycProvider: SandboxKycAdapter,
  ) {}

  async verify(user: AuthUser, dto: VerifyKycDto) {
    // Validate allowed image extensions (SEC-11)
    for (const url of [dto.frontImageUrl, dto.backImageUrl, dto.selfieUrl]) {
      if (url && /\.(php|html|js|exe|sh)(\?|$)/i.test(url)) {
        throw new BadRequestException('Định dạng tệp ảnh không được phép');
      }
    }

    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId || 1 },
      async (client) => {
        const custRes = await client.query(`SELECT * FROM customer WHERE user_id = $1`, [user.sub]);
        if (!custRes.rowCount) throw new BadRequestException('Không tìm thấy hồ sơ khách hàng');
        const existingRec = await client.query(`SELECT * FROM kyc_record WHERE customer_id = $1`, [user.sub]);

        let kycType: 'FULL' | 'FAST' = existingRec.rowCount && custRes.rows[0].kyc_status === 'VERIFIED' ? 'FAST' : 'FULL';
        let faceScore = 0;
        let providerRef = '';
        let liveness = true;

        if (kycType === 'FULL') {
          if (!dto.idNumber || !dto.frontImageUrl || !dto.backImageUrl) {
            throw new BadRequestException('Cần cung cấp số CCCD và ảnh CCCD 2 mặt để xác minh lần đầu');
          }
          const result = await this.kycProvider.verifyFull({
            idNumber: dto.idNumber,
            fullName: dto.ocrFullName || '',
            frontImageUrl: dto.frontImageUrl,
            backImageUrl: dto.backImageUrl,
            selfieUrl: dto.selfieUrl,
          });
          faceScore = result.faceScore;
          providerRef = result.providerRef;
          liveness = result.livenessPassed;

          const status = !liveness || faceScore < 0.6 ? 'REJECTED' : faceScore >= this.threshold ? 'VERIFIED' : 'PENDING_REVIEW';
          const enc = encryptSensitiveField(dto.idNumber);
          const masked = `${dto.idNumber.slice(0, 3)}****${dto.idNumber.slice(-3)}`;

          await client.query(
            `INSERT INTO kyc_record(customer_id, id_number_enc, id_number_masked, ocr_full_name, front_image_url, back_image_url, selfie_url, face_score, provider_ref, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (customer_id) DO UPDATE SET
               id_number_enc = EXCLUDED.id_number_enc,
               id_number_masked = EXCLUDED.id_number_masked,
               selfie_url = EXCLUDED.selfie_url,
               face_score = EXCLUDED.face_score,
               provider_ref = EXCLUDED.provider_ref,
               status = EXCLUDED.status,
               updated_at = now()`,
            [user.sub, enc, masked, dto.ocrFullName || '', dto.frontImageUrl, dto.backImageUrl, dto.selfieUrl, faceScore, providerRef, status],
          );
          await client.query(`UPDATE customer SET kyc_status = $1, updated_at = now() WHERE user_id = $2`, [status, user.sub]);
        } else {
          const result = await this.kycProvider.verifyFaceFast({
            selfieUrl: dto.selfieUrl,
            referenceSelfieUrl: existingRec.rows[0].selfie_url,
          });
          faceScore = result.faceScore;
          providerRef = result.providerRef;
          liveness = result.livenessPassed;
        }

        const verificationStatus =
          !liveness || faceScore < 0.6
            ? 'REJECTED'
            : faceScore >= this.threshold
              ? 'VERIFIED'
              : 'PENDING_REVIEW';

        if (dto.orderCode) {
          const oRes = await client.query(
            `SELECT id, status FROM rental_order WHERE public_order_code = $1 FOR UPDATE`,
            [dto.orderCode],
          );
          if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn thuê');
          const order = oRes.rows[0];
          await client.query(
            `INSERT INTO kyc_verification(order_id, customer_id, kyc_type, face_score, selfie_url, status)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [order.id, user.sub, kycType, faceScore, dto.selfieUrl, verificationStatus],
          );
          if (verificationStatus === 'VERIFIED' && order.status === 'PENDING_KYC') {
            await client.query(`UPDATE rental_order SET status = 'PENDING_SIGN', updated_at = now() WHERE id = $1`, [
              order.id,
            ]);
          }
        }

        return {
          kycType,
          faceScore,
          status: verificationStatus,
          providerRef,
        };
      },
    );
  }

  async getStatus(user: AuthUser, orderCode?: string) {
    const cust = await this.db.query(
      `SELECT c.kyc_status, kr.id_number_masked, kr.face_score
         FROM customer c LEFT JOIN kyc_record kr ON kr.customer_id = c.user_id
        WHERE c.user_id = $1`,
      [user.sub],
    );
    let orderKyc = null;
    if (orderCode) {
      const ov = await this.db.query(
        `SELECT kv.* FROM kyc_verification kv
           JOIN rental_order o ON o.id = kv.order_id
          WHERE o.public_order_code = $1 AND kv.customer_id = $2
          ORDER BY kv.created_at DESC LIMIT 1`,
        [orderCode, user.sub],
      );
      orderKyc = ov.rows[0] ?? null;
    }
    return {
      accountKycStatus: cust.rows[0]?.kyc_status || 'UNVERIFIED',
      idNumberMasked: cust.rows[0]?.id_number_masked || null,
      orderKyc,
    };
  }

  async listPendingReviews() {
    const res = await this.db.query(
      `SELECT kv.id, kv.kyc_type, kv.face_score, kv.status, kv.created_at,
              u.full_name, kr.id_number_masked, kr.front_image_url, kr.back_image_url, kr.selfie_url,
              o.public_order_code
         FROM kyc_verification kv
         JOIN app_user u ON u.id = kv.customer_id
         JOIN kyc_record kr ON kr.customer_id = kv.customer_id
         JOIN rental_order o ON o.id = kv.order_id
        WHERE kv.status = 'PENDING_REVIEW'
        ORDER BY kv.created_at ASC`,
    );
    return res.rows;
  }

  async manualReview(reviewer: AuthUser, kycVerificationId: number, dto: ReviewKycDto) {
    return this.db.withTransaction(
      { userId: reviewer.sub, role: reviewer.role, branchId: reviewer.branchId || 1 },
      async (client) => {
        const kvRes = await client.query(`SELECT * FROM kyc_verification WHERE id = $1 FOR UPDATE`, [kycVerificationId]);
        if (!kvRes.rowCount) throw new NotFoundException('Không tìm thấy hồ sơ eKYC');
        const kv = kvRes.rows[0];
        await client.query(
          `UPDATE kyc_verification SET status = $1, reviewer_id = $2, review_note = $3, updated_at = now() WHERE id = $4`,
          [dto.decision, reviewer.sub, dto.note || '', kycVerificationId],
        );
        await client.query(`UPDATE customer SET kyc_status = $1 WHERE user_id = $2`, [dto.decision, kv.customer_id]);
        await client.query(`UPDATE kyc_record SET status = $1 WHERE customer_id = $2`, [dto.decision, kv.customer_id]);
        if (dto.decision === 'VERIFIED') {
          await client.query(
            `UPDATE rental_order SET status = 'PENDING_SIGN', updated_at = now() WHERE id = $1 AND status = 'PENDING_KYC'`,
            [kv.order_id],
          );
        }
        return { id: kycVerificationId, status: dto.decision };
      },
    );
  }
}

@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post('verify')
  @UseGuards(JwtAuthGuard)
  verify(@Req() req: Request & { user: AuthUser }, @Body() dto: VerifyKycDto) {
    return this.kycService.verify(req.user, dto);
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  status(@Req() req: Request & { user: AuthUser }, @Query('orderCode') orderCode?: string) {
    return this.kycService.getStatus(req.user, orderCode);
  }

  @Get('pending')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('REVIEW_KYC')
  listPending() {
    return this.kycService.listPendingReviews();
  }

  @Post('review/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequirePermissions('REVIEW_KYC')
  review(
    @Req() req: Request & { user: AuthUser },
    @Param('id') id: string,
    @Body() dto: ReviewKycDto,
  ) {
    return this.kycService.manualReview(req.user, Number(id), dto);
  }
}
