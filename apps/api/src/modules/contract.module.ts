import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { Request } from 'express';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard } from '../common/guards/auth.guard';
import {
  generateNumericOtp,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualHex,
} from '../common/security/crypto.util';
import { NotificationService } from './notification.service';

@Injectable()
export class ContractService {
  private readonly otpSecret = process.env.OTP_HMAC_SECRET || 'change-me-otp-hmac-secret-dev';

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifier: NotificationService,
  ) {}

  private async buildContractPdfBytes(order: any, items: any[], verifyCode?: string): Promise<Buffer> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    const lines = [
      'HOP DONG THUE THIET BI DIEN TU - TECHCAMP RENTAL',
      `Ma don: ${order.public_order_code}`,
      `Khach hang: ${order.full_name} (${order.email})`,
      `Thoi gian thue: ${order.start_date} (${order.start_shift}) - ${order.slot_count} ca`,
      `Nhan: ${new Date(order.pickup_at).toISOString()} | Tra: ${new Date(order.return_at).toISOString()}`,
      `Hinh thuc: ${order.fulfillment_pickup} / ${order.fulfillment_return}`,
      `Tien thue: ${Number(order.total_rent).toLocaleString('en-US')} VND | Phi giao: ${Number(order.delivery_fee).toLocaleString('en-US')} VND`,
      `Tong coc: ${Number(order.deposit_total).toLocaleString('en-US')} VND (Online: ${Number(order.online_deposit).toLocaleString('en-US')} VND)`,
      'Danh muc thiet bi theo Serial:',
      ...items.map(
        (it, i) => `  ${i + 1}. ${it.model_name} | Serial: ${it.serial || 'N/A'} | Coc: ${Number(it.deposit_amount).toLocaleString('en-US')} VND`,
      ),
      'Dieu khoan chinh:',
      '1. Huy truoc 24h hoan 100% tien thue; sau 24h hoac no-show mat 50% tien thue. Coc luon duoc hoan.',
      '2. An han tra tre 60 phut; qua han tinh phi 150% gia nua ngay moi ca tre.',
      '3. Nguoi dat chiu trach nhiem ve thiet bi duoc ban giao qua ma QR nhan don.',
      verifyCode ? `Ma xac thuc SHA-256: ${verifyCode}` : 'Trang thai: Cho ky OTP qua Email',
    ];

    let y = 790;
    lines.forEach((line, idx) => {
      const asciiSafe = line.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
      page.drawText(asciiSafe, {
        x: 45,
        y,
        size: idx === 0 ? 14 : 10,
        font: idx === 0 ? bold : font,
        color: rgb(0.1, 0.12, 0.16),
      });
      y -= idx === 0 ? 28 : 18;
    });

    const bytes = await doc.save();
    return Buffer.from(bytes);
  }

  async prepareAndSendOtp(user: AuthUser, publicCode: string) {
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT o.*, u.email, u.full_name
             FROM rental_order o JOIN app_user u ON u.id = o.customer_id
            WHERE o.public_order_code = $1 FOR UPDATE`,
          [publicCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn thuê');
        const order = oRes.rows[0];
        if (!['PENDING_SIGN', 'PENDING_PAYMENT'].includes(order.status)) {
          throw new BadRequestException('Đơn chưa hoàn tất eKYC hoặc đã qua bước ký hợp đồng');
        }

        const sendCount = await this.redis.incrWithWindow(`rl:otp:${order.email}`, 600);
        if (sendCount > 3) {
          throw new BadRequestException('Đã vượt giới hạn gửi OTP (tối đa 3 lần trong 10 phút)');
        }

        const itemsRes = await client.query(
          `SELECT oi.*, pm.name AS model_name, au.serial
             FROM order_item oi
             JOIN product_model pm ON pm.id = oi.model_id
             LEFT JOIN asset_unit au ON au.id = oi.unit_id
            WHERE oi.order_id = $1`,
          [order.id],
        );

        const pdfBuffer = await this.buildContractPdfBytes(order, itemsRes.rows);
        const pdfHash = sha256Hex(pdfBuffer);
        const otp = generateNumericOtp(6);
        const otpHash = hmacSha256Hex(this.otpSecret, `${order.id}:${pdfHash}:${otp}`);

        await client.query(
          `INSERT INTO contract(order_id, file_url, pdf_hash, otp_hash, otp_expires_at, otp_attempts, status)
           VALUES ($1, $2, $3, $4, now() + interval '5 minutes', 0, 'OTP_SENT')
           ON CONFLICT (order_id) DO UPDATE SET
             pdf_hash = EXCLUDED.pdf_hash,
             otp_hash = EXCLUDED.otp_hash,
             otp_expires_at = EXCLUDED.otp_expires_at,
             otp_attempts = 0,
             status = 'OTP_SENT'`,
          [order.id, `/api/verify/${order.public_order_code}`, pdfHash, otpHash],
        );

        await this.notifier.sendEmail({
          to: order.email,
          subject: `[TechCamp] Mã OTP ký hợp đồng đơn ${order.public_order_code}`,
          html: `<p>Mã OTP ký hợp đồng của bạn là: <strong>${otp}</strong></p><p>Mã có hiệu lực trong 5 phút và gắn với mã băm hợp đồng <code>${pdfHash.slice(0, 12)}</code>.</p>`,
          attachments: [{ filename: `HopDong-${order.public_order_code}.pdf`, content: pdfBuffer }],
        });

        if (process.env.NODE_ENV !== 'production') {
          console.log(`[OTP Contract] Order ${order.public_order_code} -> OTP: ${otp}`);
        }

        return {
          publicOrderCode: order.public_order_code,
          pdfHashPrefix: pdfHash.slice(0, 12),
          expiresInSeconds: 300,
          devOtp: process.env.NODE_ENV !== 'production' ? otp : undefined,
        };
      },
    );
  }

  async signContract(user: AuthUser, publicCode: string, otpInput: string, ip: string, userAgent: string) {
    return this.db.withTransaction(
      { userId: user.sub, role: user.role, branchId: user.branchId },
      async (client) => {
        const oRes = await client.query(
          `SELECT o.*, u.email, u.full_name
             FROM rental_order o JOIN app_user u ON u.id = o.customer_id
            WHERE o.public_order_code = $1 FOR UPDATE`,
          [publicCode],
        );
        if (!oRes.rowCount) throw new NotFoundException('Không tìm thấy đơn thuê');
        const order = oRes.rows[0];

        const cRes = await client.query(`SELECT * FROM contract WHERE order_id = $1 FOR UPDATE`, [order.id]);
        if (!cRes.rowCount) throw new BadRequestException('Hợp đồng chưa được khởi tạo OTP');
        const contract = cRes.rows[0];

        if (contract.status === 'SIGNED') {
          return { signed: true, pdfHash: contract.pdf_hash, verifyCode: contract.pdf_hash.slice(0, 12) };
        }
        if (contract.otp_locked_until && new Date(contract.otp_locked_until) > new Date()) {
          throw new ForbiddenException('Nhập sai OTP quá 5 lần. Chức năng ký bị khóa 15 phút.');
        }
        if (!contract.otp_expires_at || new Date(contract.otp_expires_at) < new Date()) {
          throw new BadRequestException('Mã OTP đã hết hạn (5 phút), vui lòng yêu cầu mã mới');
        }

        const expectedHash = hmacSha256Hex(
          this.otpSecret,
          `${order.id}:${contract.pdf_hash}:${otpInput.trim()}`,
        );
        if (!timingSafeEqualHex(expectedHash, contract.otp_hash)) {
          const attempts = Number(contract.otp_attempts || 0) + 1;
          const locked = attempts >= 5;
          await client.query(
            `UPDATE contract
                SET otp_attempts = $1,
                    otp_locked_until = CASE WHEN $2 THEN now() + interval '15 minutes' ELSE NULL END
              WHERE id = $3`,
            [attempts, locked, contract.id],
          );
          throw new BadRequestException(
            locked ? 'Sai OTP 5 lần, khóa ký 15 phút' : `Mã OTP không đúng (còn ${5 - attempts} lần thử)`,
          );
        }

        const itemsRes = await client.query(
          `SELECT oi.*, pm.name AS model_name, au.serial
             FROM order_item oi JOIN product_model pm ON pm.id = oi.model_id LEFT JOIN asset_unit au ON au.id = oi.unit_id
            WHERE oi.order_id = $1`,
          [order.id],
        );
        const signedPdf = await this.buildContractPdfBytes(order, itemsRes.rows, contract.pdf_hash.slice(0, 12));

        await client.query(
          `UPDATE contract
              SET status = 'SIGNED', signed_at = now(), signer_ip = $1, signer_device = $2
            WHERE id = $3`,
          [ip || 'unknown', userAgent?.slice(0, 200) || 'web', contract.id],
        );

        if (order.status === 'PENDING_SIGN') {
          await client.query(`UPDATE rental_order SET status = 'PENDING_PAYMENT', updated_at = now() WHERE id = $1`, [
            order.id,
          ]);
        }

        await this.notifier.sendEmail({
          to: order.email,
          subject: `[TechCamp] Hợp đồng điện tử đã ký - ${order.public_order_code}`,
          html: `<p>Hợp đồng đơn <strong>${order.public_order_code}</strong> đã được ký thành công.</p><p>Mã xác thực: <code>${contract.pdf_hash.slice(0, 12)}</code></p>`,
          attachments: [{ filename: `HopDong-DaKy-${order.public_order_code}.pdf`, content: signedPdf }],
        });

        return {
          signed: true,
          pdfHash: contract.pdf_hash,
          verifyCode: contract.pdf_hash.slice(0, 12),
          verifyUrl: `/verify/${order.public_order_code}`,
        };
      },
    );
  }

  async verifyContractPublic(contractRef: string) {
    const res = await this.db.query(
      `SELECT c.id, c.pdf_hash, c.status, c.signed_at, o.public_order_code, o.start_date, o.slot_count
         FROM contract c
         JOIN rental_order o ON o.id = c.order_id
        WHERE o.public_order_code = $1 OR c.id::text = $1`,
      [contractRef],
    );
    if (!res.rowCount) throw new NotFoundException('Không tìm thấy hợp đồng');
    const row = res.rows[0];
    const verifyUrl = `${process.env.APP_BASE_URL || 'http://localhost:3000'}/verify/${row.public_order_code}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 160 });
    return {
      publicOrderCode: row.public_order_code,
      status: row.status,
      signedAt: row.signed_at,
      pdfHash: row.pdf_hash,
      verifyCode: row.pdf_hash ? row.pdf_hash.slice(0, 12) : null,
      integrityValid: row.status === 'SIGNED' && Boolean(row.pdf_hash),
      qrDataUrl,
    };
  }
}

@Controller()
export class ContractController {
  constructor(private readonly contractService: ContractService) {}

  @Post('orders/:publicCode/contract/send-otp')
  @UseGuards(JwtAuthGuard)
  sendOtp(@Req() req: Request & { user: AuthUser }, @Param('publicCode') publicCode: string) {
    return this.contractService.prepareAndSendOtp(req.user, publicCode);
  }

  @Post('orders/:publicCode/contract/sign')
  @UseGuards(JwtAuthGuard)
  sign(
    @Req() req: Request & { user: AuthUser },
    @Param('publicCode') publicCode: string,
    @Body('otp') otp: string,
  ) {
    return this.contractService.signContract(
      req.user,
      publicCode,
      otp || '',
      req.ip || '',
      req.headers['user-agent'] || '',
    );
  }

  @Get('verify/:contractId')
  verifyPublic(@Param('contractId') contractId: string) {
    return this.contractService.verifyContractPublic(contractId);
  }
}
