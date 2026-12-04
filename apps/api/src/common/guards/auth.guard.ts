import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { Permission, ROLE_PERMISSIONS, UserRole } from '@rental/shared';

export interface AuthUser {
  sub: number;
  email: string;
  role: UserRole;
  branchId: number;
  emailVerified: boolean;
}

export const ROLES_KEY = 'roles';
export const PERMISSIONS_KEY = 'permissions';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const authHeader: string | undefined = req.headers.authorization;
    const cookieToken: string | undefined = req.cookies?.tc_access;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken;

    if (!token) {
      throw new UnauthorizedException('Vui lòng đăng nhập');
    }
    try {
      const secret = process.env.JWT_ACCESS_SECRET || 'change-me-access-secret-min-32-chars-dev';
      const payload = jwt.verify(token, secret) as unknown as AuthUser;
      req.user = payload;
      return true;
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    }
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPerms = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles?.length && !requiredPerms?.length) return true;

    const req = context.switchToHttp().getRequest();
    const user: AuthUser | undefined = req.user;
    if (!user) throw new UnauthorizedException();

    if (requiredRoles?.length && !requiredRoles.includes(user.role)) {
      throw new ForbiddenException('Bạn không có vai trò phù hợp cho thao tác này');
    }
    if (requiredPerms?.length) {
      const userPerms = ROLE_PERMISSIONS[user.role] ?? [];
      const hasAll = requiredPerms.every((p) => userPerms.includes(p));
      if (!hasAll) {
        throw new ForbiddenException('Bạn không đủ quyền thực hiện thao tác này');
      }
    }
    return true;
  }
}

@Injectable()
export class CsrfOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    if (req.path?.startsWith('/api/webhooks/') || req.path === '/api/track') return true;

    const origin = req.headers.origin as string | undefined;
    const allowedOrigins = [
      process.env.APP_BASE_URL || 'http://localhost:3000',
      process.env.ADMIN_BASE_URL || 'http://localhost:5173',
    ];
    if (origin && !allowedOrigins.some((a) => origin.startsWith(a))) {
      throw new ForbiddenException('Origin không được phép (CSRF protection)');
    }
    // Double-submit CSRF check when using cookie auth without Bearer header
    if (!req.headers.authorization && req.cookies?.tc_access) {
      const csrfCookie = req.cookies?.tc_csrf;
      const csrfHeader = req.headers['x-csrf-token'];
      if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
        throw new ForbiddenException('CSRF token không hợp lệ');
      }
    }
    return true;
  }
}
