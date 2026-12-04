import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import jwt from 'jsonwebtoken';
import { Request, Response } from 'express';
import { DatabaseService } from '../common/database/database.service';
import { RedisService } from '../common/redis/redis.service';
import { AuthUser, JwtAuthGuard } from '../common/guards/auth.guard';
import {
  DUMMY_ARGON2_HASH,
  hashPasswordArgon2id,
  randomTokenBase64Url,
  sha256Hex,
  validatePasswordPolicy,
  verifyPasswordArgon2id,
} from '../common/security/crypto.util';
import { NotificationService } from './notification.service';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email: string;

  @IsString()
  @MinLength(10, { message: 'Mật khẩu tối thiểu 10 ký tự' })
  password: string;

  @IsString()
  fullName: string;

  @IsString()
  phone: string;

  @IsOptional()
  @IsString()
  district?: string;
}

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  password: string;
}

export class TokenDto {
  @IsString()
  token: string;
}

export class ResetPasswordDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(10)
  newPassword: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifier: NotificationService,
  ) {}

  private signAccessToken(user: {
    id: number;
    email: string;
    role: string;
    branch_id: number;
    email_verified: boolean;
  }): string {
    const secret = process.env.JWT_ACCESS_SECRET || 'change-me-access-secret-min-32-chars-dev';
    return jwt.sign(
      {
        sub: Number(user.id),
        email: user.email,
        role: user.role,
        branchId: Number(user.branch_id || 1),
        emailVerified: Boolean(user.email_verified),
      },
      secret,
      { expiresIn: '15m' },
    );
  }

  async register(dto: RegisterDto): Promise<{ message: string; userId: number; devVerifyToken?: string }> {
    const email = dto.email.trim().toLowerCase();
    try {
      validatePasswordPolicy(dto.password, email);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Mật khẩu không hợp lệ');
    }

    const existing = await this.db.query(`SELECT id FROM app_user WHERE email = $1`, [email]);
    if (existing.rowCount) {
      throw new BadRequestException('Email đã được đăng ký');
    }

    const passwordHash = await hashPasswordArgon2id(dto.password);
    const rawToken = randomTokenBase64Url(32);
    const tokenHash = sha256Hex(rawToken);

    const userId = await this.db.withTransaction({ role: 'SYSTEM' }, async (client) => {
      const uRes = await client.query(
        `INSERT INTO app_user(user_type, email, password_hash, email_verified, full_name, phone, role, branch_id, status)
         VALUES ('CUSTOMER', $1, $2, false, $3, $4, 'CUSTOMER', 1, 'ACTIVE')
         RETURNING id`,
        [email, passwordHash, dto.fullName.trim(), dto.phone.trim()],
      );
      const uid = Number(uRes.rows[0].id);
      await client.query(
        `INSERT INTO customer(user_id, district, kyc_status) VALUES ($1, $2, 'UNVERIFIED')`,
        [uid, dto.district || 'Quận 1'],
      );
      await client.query(`INSERT INTO loyalty_account(customer_id, points) VALUES ($1, 0)`, [uid]);
      await client.query(
        `INSERT INTO email_token(user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'VERIFY_EMAIL', $2, now() + interval '30 minutes')`,
        [uid, tokenHash],
      );
      return uid;
    });

    const verifyUrl = `${process.env.APP_BASE_URL || 'http://localhost:3000'}/verify-email?token=${rawToken}`;
    await this.notifier.sendEmail({
      to: email,
      subject: 'Xác minh tài khoản TechCamp Rental',
      html: `<p>Xin chào ${dto.fullName},</p><p>Vui lòng bấm liên kết sau (hiệu lực 30 phút) để xác minh email trước khi đặt thuê:</p><p><a href="${verifyUrl}">${verifyUrl}</a></p>`,
    });

    return {
      message: 'Đăng ký thành công. Vui lòng kiểm tra email để xác minh tài khoản.',
      userId,
      devVerifyToken: process.env.NODE_ENV !== 'production' ? rawToken : undefined,
    };
  }

  async verifyEmail(rawToken: string): Promise<{ message: string }> {
    const tokenHash = sha256Hex(rawToken);
    await this.db.withTransaction({ role: 'SYSTEM' }, async (client) => {
      const tRes = await client.query(
        `SELECT id, user_id, expires_at, used_at FROM email_token
          WHERE token_hash = $1 AND purpose = 'VERIFY_EMAIL' FOR UPDATE`,
        [tokenHash],
      );
      if (!tRes.rowCount) {
        throw new BadRequestException('Liên kết xác minh không hợp lệ');
      }
      const row = tRes.rows[0];
      if (row.used_at) {
        throw new BadRequestException('Liên kết xác minh đã được sử dụng');
      }
      if (new Date(row.expires_at) < new Date()) {
        throw new BadRequestException('Liên kết xác minh đã hết hạn (30 phút)');
      }
      await client.query(`UPDATE email_token SET used_at = now() WHERE id = $1`, [row.id]);
      await client.query(`UPDATE app_user SET email_verified = true, updated_at = now() WHERE id = $1`, [row.user_id]);
    });
    return { message: 'Xác minh email thành công' };
  }

  async resendVerification(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const count = await this.redis.incrWithWindow(`rl:verify:${email}`, 3600);
    if (count > 3) {
      throw new BadRequestException('Đã vượt giới hạn gửi lại email xác minh (tối đa 3 lần/giờ)');
    }
    const uRes = await this.db.query(`SELECT id, full_name, email_verified FROM app_user WHERE email = $1`, [email]);
    if (uRes.rowCount && !uRes.rows[0].email_verified) {
      const rawToken = randomTokenBase64Url(32);
      await this.db.query(
        `INSERT INTO email_token(user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'VERIFY_EMAIL', $2, now() + interval '30 minutes')`,
        [uRes.rows[0].id, sha256Hex(rawToken)],
      );
      const verifyUrl = `${process.env.APP_BASE_URL || 'http://localhost:3000'}/verify-email?token=${rawToken}`;
      await this.notifier.sendEmail({
        to: email,
        subject: 'Gửi lại liên kết xác minh email - TechCamp Rental',
        html: `<p>Liên kết xác minh (hiệu lực 30 phút): <a href="${verifyUrl}">${verifyUrl}</a></p>`,
      });
    }
    return { message: 'Nếu email tồn tại và chưa xác minh, liên kết mới đã được gửi.' };
  }

  async login(
    dto: LoginDto,
    ip: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    csrfToken: string;
    user: Record<string, unknown>;
  }> {
    const email = dto.email.trim().toLowerCase();
    const ipHash = sha256Hex(ip || 'unknown');

    // Rate limit per IP
    const ipCount = await this.redis.incrWithWindow(`rl:login:${ipHash}`, 900);
    if (ipCount > 30) {
      throw new ForbiddenException('Quá nhiều lần thử đăng nhập từ IP này, vui lòng thử lại sau');
    }

    const uRes = await this.db.query(
      `SELECT id, public_id, email, password_hash, email_verified, full_name, phone, role, branch_id, status, failed_login, locked_until
         FROM app_user WHERE email = $1`,
      [email],
    );

    if (!uRes.rowCount) {
      await verifyPasswordArgon2id(DUMMY_ARGON2_HASH, dto.password);
      await this.db.query(
        `INSERT INTO login_attempt(email, ip_hash, success, reason) VALUES ($1, $2, false, 'USER_NOT_FOUND')`,
        [email, ipHash],
      );
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }

    const user = uRes.rows[0];
    if (user.status === 'DISABLED') {
      throw new ForbiddenException('Tài khoản đã bị vô hiệu hóa');
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await this.db.query(
        `INSERT INTO login_attempt(email, ip_hash, success, reason) VALUES ($1, $2, false, 'LOCKED')`,
        [email, ipHash],
      );
      throw new ForbiddenException('Tài khoản đang bị tạm khóa 15 phút do nhập sai mật khẩu quá 5 lần');
    }

    const ok = await verifyPasswordArgon2id(user.password_hash, dto.password);
    if (!ok) {
      const nextFails = Number(user.failed_login || 0) + 1;
      const shouldLock = nextFails >= 5;
      await this.db.query(
        `UPDATE app_user
            SET failed_login = $1,
                locked_until = CASE WHEN $2 THEN now() + interval '15 minutes' ELSE NULL END,
                updated_at = now()
          WHERE id = $3`,
        [nextFails, shouldLock, user.id],
      );
      await this.db.query(
        `INSERT INTO login_attempt(email, ip_hash, success, reason) VALUES ($1, $2, false, 'INVALID_PASSWORD')`,
        [email, ipHash],
      );
      if (shouldLock) {
        await this.db.query(
          `INSERT INTO alert(alert_type, target_entity, target_id, severity, message)
           VALUES ('BRUTE_FORCE_LOGIN', 'USER', $1, 'HIGH', $2)`,
          [email, `Tài khoản ${email} bị khóa 15 phút sau ${nextFails} lần nhập sai mật khẩu`],
        );
      }
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }

    // Success: reset failure counter & issue rotating refresh token
    await this.db.query(
      `UPDATE app_user SET failed_login = 0, locked_until = NULL, updated_at = now() WHERE id = $1`,
      [user.id],
    );
    await this.db.query(
      `INSERT INTO login_attempt(email, ip_hash, success, reason) VALUES ($1, $2, true, 'OK')`,
      [email, ipHash],
    );

    const refreshToken = randomTokenBase64Url(40);
    await this.db.query(
      `INSERT INTO refresh_token(user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '7 days')`,
      [user.id, sha256Hex(refreshToken)],
    );

    const accessToken = this.signAccessToken(user);
    const csrfToken = randomTokenBase64Url(16);

    return {
      accessToken,
      refreshToken,
      csrfToken,
      user: {
        id: Number(user.id),
        publicId: user.public_id,
        email: user.email,
        fullName: user.full_name,
        phone: user.phone,
        role: user.role,
        branchId: Number(user.branch_id),
        emailVerified: Boolean(user.email_verified),
      },
    };
  }

  async refresh(rawRefresh: string): Promise<{ accessToken: string; refreshToken: string }> {
    const hash = sha256Hex(rawRefresh);
    return this.db.withTransaction({ role: 'SYSTEM' }, async (client) => {
      const res = await client.query(
        `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at,
                u.email, u.role, u.branch_id, u.email_verified, u.status
           FROM refresh_token rt
           JOIN app_user u ON u.id = rt.user_id
          WHERE rt.token_hash = $1 FOR UPDATE`,
        [hash],
      );
      if (!res.rowCount || res.rows[0].revoked_at || new Date(res.rows[0].expires_at) < new Date()) {
        throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn');
      }
      const row = res.rows[0];
      if (row.status !== 'ACTIVE') {
        throw new ForbiddenException('Tài khoản đã bị khóa');
      }
      await client.query(`UPDATE refresh_token SET revoked_at = now() WHERE id = $1`, [row.id]);
      const nextRefresh = randomTokenBase64Url(40);
      await client.query(
        `INSERT INTO refresh_token(user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '7 days')`,
        [row.user_id, sha256Hex(nextRefresh)],
      );
      return {
        accessToken: this.signAccessToken({
          id: Number(row.user_id),
          email: row.email,
          role: row.role,
          branch_id: Number(row.branch_id),
          email_verified: Boolean(row.email_verified),
        }),
        refreshToken: nextRefresh,
      };
    });
  }

  async forgotPassword(emailInput: string): Promise<{ message: string; devResetToken?: string }> {
    const email = emailInput.trim().toLowerCase();
    const uRes = await this.db.query(`SELECT id FROM app_user WHERE email = $1`, [email]);
    let rawToken: string | undefined;
    if (uRes.rowCount) {
      rawToken = randomTokenBase64Url(32);
      await this.db.query(
        `INSERT INTO email_token(user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'RESET_PASSWORD', $2, now() + interval '30 minutes')`,
        [uRes.rows[0].id, sha256Hex(rawToken)],
      );
      const url = `${process.env.APP_BASE_URL || 'http://localhost:3000'}/reset-password?token=${rawToken}`;
      await this.notifier.sendEmail({
        to: email,
        subject: 'Đặt lại mật khẩu TechCamp Rental',
        html: `<p>Liên kết đặt lại mật khẩu (hiệu lực 30 phút): <a href="${url}">${url}</a></p>`,
      });
    }
    return {
      message: 'Nếu email hợp lệ, hướng dẫn đặt lại mật khẩu đã được gửi.',
      devResetToken: process.env.NODE_ENV !== 'production' ? rawToken : undefined,
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const tokenHash = sha256Hex(dto.token);
    await this.db.withTransaction({ role: 'SYSTEM' }, async (client) => {
      const tRes = await client.query(
        `SELECT et.id, et.user_id, et.expires_at, et.used_at, u.email
           FROM email_token et JOIN app_user u ON u.id = et.user_id
          WHERE et.token_hash = $1 AND et.purpose = 'RESET_PASSWORD' FOR UPDATE`,
        [tokenHash],
      );
      if (!tRes.rowCount || tRes.rows[0].used_at || new Date(tRes.rows[0].expires_at) < new Date()) {
        throw new BadRequestException('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn (30 phút)');
      }
      const row = tRes.rows[0];
      try {
        validatePasswordPolicy(dto.newPassword, row.email);
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : 'Mật khẩu không hợp lệ');
      }
      const newHash = await hashPasswordArgon2id(dto.newPassword);
      await client.query(`UPDATE email_token SET used_at = now() WHERE id = $1`, [row.id]);
      await client.query(
        `UPDATE app_user SET password_hash = $1, failed_login = 0, locked_until = NULL, updated_at = now() WHERE id = $2`,
        [newHash, row.user_id],
      );
      await client.query(`UPDATE refresh_token SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
        row.user_id,
      ]);
    });
    return { message: 'Đặt lại mật khẩu thành công' };
  }

  async getMe(userId: number): Promise<Record<string, unknown>> {
    const res = await this.db.query(
      `SELECT u.id, u.public_id, u.email, u.full_name, u.phone, u.role, u.branch_id, u.email_verified,
              c.kyc_status, c.district, c.blacklist_flag, c.refund_bank_name, c.refund_bank_account, c.refund_bank_holder,
              COALESCE(la.points, 0) AS loyalty_points
         FROM app_user u
         LEFT JOIN customer c ON c.user_id = u.id
         LEFT JOIN loyalty_account la ON la.customer_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    if (!res.rowCount) throw new UnauthorizedException();
    return res.rows[0];
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('verify-email')
  @HttpCode(200)
  verifyEmail(@Body() dto: TokenDto) {
    return this.authService.verifyEmail(dto.token);
  }

  @Post('resend-verification')
  @HttpCode(200)
  resendVerification(@Body('email') email: string) {
    return this.authService.resendVerification(email);
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto, req.ip || '');
    const isProd = process.env.NODE_ENV === 'production';
    res.cookie('tc_access', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      maxAge: 15 * 60 * 1000,
    });
    res.cookie('tc_refresh', result.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.cookie('tc_csrf', result.csrfToken, {
      httpOnly: false,
      sameSite: 'lax',
      secure: isProd,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return result;
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Body('refreshToken') bodyToken?: string) {
    const token = bodyToken || req.cookies?.tc_refresh;
    if (!token) throw new UnauthorizedException('Thiếu refresh token');
    return this.authService.refresh(token);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('tc_access');
    res.clearCookie('tc_refresh');
    res.clearCookie('tc_csrf');
    return { message: 'Đã đăng xuất' };
  }

  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body('email') email: string) {
    return this.authService.forgotPassword(email);
  }

  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: Request & { user: AuthUser }) {
    return this.authService.getMe(req.user.sub);
  }
}
