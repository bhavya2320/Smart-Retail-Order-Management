import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { User, UserRole } from '../shared/types.ts';
import { db, generateId, HttpError, sanitizeUser, type DatabaseState, type StoredRefreshToken } from './db.ts';

function resolveJwtSecrets(): { accessSecret: string; refreshSecret: string } {
  const envAccess = process.env.JWT_SECRET?.trim();
  const envRefresh = process.env.JWT_REFRESH_SECRET?.trim();
  if (envAccess && envRefresh) {
    return { accessSecret: envAccess, refreshSecret: envRefresh };
  }
  if (process.env.NODE_ENV === 'production') {
    return {
      accessSecret: envAccess || crypto.randomBytes(32).toString('hex'),
      refreshSecret: envRefresh || crypto.randomBytes(32).toString('hex'),
    };
  }
  const secretFile = path.resolve(process.cwd(), 'data', '.jwt_secrets.json');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = JSON.parse(fs.readFileSync(secretFile, 'utf8')) as {
        accessSecret?: string;
        refreshSecret?: string;
      };
      if (saved.accessSecret && saved.refreshSecret) {
        return {
          accessSecret: envAccess || saved.accessSecret,
          refreshSecret: envRefresh || saved.refreshSecret,
        };
      }
    }
  } catch {
    // regenerate cleanly below
  }
  const generated = {
    accessSecret: envAccess || crypto.randomBytes(32).toString('hex'),
    refreshSecret: envRefresh || crypto.randomBytes(32).toString('hex'),
  };
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, JSON.stringify(generated), { mode: 0o600 });
  } catch {
    // fall back to in-memory secrets if filesystem is read-only
  }
  return generated;
}

const { accessSecret: ACCESS_SECRET, refreshSecret: REFRESH_SECRET } = resolveJwtSecrets();
const ACCESS_TTL = '15m';
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_COOKIE_NAME = 'ledgerline_rt';

export interface AccessTokenPayload {
  sub: string;
  shopId: string;
  role: UserRole;
  email: string;
  typ: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  shopId: string;
  jti: string;
  fam: string;
  typ: 'refresh';
}

export interface AuthenticatedRequest extends Request {
  auth?: User;
  requestId?: string;
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function signAccessToken(user: User): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    shopId: user.shopId,
    role: user.role,
    email: user.email,
    typ: 'access',
  };
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: ACCESS_TTL });
}

export function issueRefreshToken(
  state: DatabaseState,
  user: User,
  options?: { familyId?: string; userAgent?: string }
): { token: string; record: StoredRefreshToken } {
  const jti = generateId('rt');
  const familyId = options?.familyId || generateId('fam');
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS).toISOString();
  const payload: RefreshTokenPayload = {
    sub: user.id,
    shopId: user.shopId,
    jti,
    fam: familyId,
    typ: 'refresh',
  };
  const token = jwt.sign(payload, REFRESH_SECRET, { expiresIn: '7d' });
  const record: StoredRefreshToken = {
    id: jti,
    userId: user.id,
    shopId: user.shopId,
    tokenHash: sha256(token),
    familyId,
    expiresAt,
    userAgent: options?.userAgent?.slice(0, 180),
    createdAt: new Date().toISOString(),
  };
  state.refreshTokens.push(record);
  if (state.refreshTokens.length > 500) {
    state.refreshTokens = state.refreshTokens.slice(-500);
  }
  return { token, record };
}

export function verifyRefreshTokenString(token: string): RefreshTokenPayload {
  try {
    const decoded = jwt.verify(token, REFRESH_SECRET) as RefreshTokenPayload;
    if (!decoded || decoded.typ !== 'refresh' || !decoded.jti || !decoded.sub) {
      throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid.');
    }
    return decoded;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof jwt.TokenExpiredError) {
      throw new HttpError(401, 'REFRESH_EXPIRED', 'Refresh token expired.');
    }
    throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid.');
  }
}

export function setRefreshCookie(req: Request, res: Response, token: string, persistent = true): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    String(process.env.APP_URL || '').startsWith('https://');
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/api/v1/auth',
  ];
  if (persistent) {
    parts.push(`Max-Age=${Math.floor(REFRESH_TTL_MS / 1000)}`);
  }
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Strict');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearRefreshCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    String(process.env.APP_URL || '').startsWith('https://');
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/api/v1/auth',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Strict');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export function verifyCsrfForCookieRoute(req: Request): void {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'LedgerlineApp') return;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(String(origin)).host;
      if (originHost === String(host)) return;
    } catch {
      // fall through
    }
  }
  // Allow non-browser API clients that send refreshToken in JSON body
  if (req.body && typeof req.body.refreshToken === 'string') return;
  throw new HttpError(403, 'CSRF_CHECK_FAILED', 'Missing or invalid origin confirmation header.');
}

export function authenticate(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new HttpError(401, 'UNAUTHORIZED', 'Authentication required.'));
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    next(new HttpError(401, 'UNAUTHORIZED', 'Authentication token missing.'));
    return;
  }
  try {
    const payload = jwt.verify(token, ACCESS_SECRET) as AccessTokenPayload;
    if (!payload || payload.typ !== 'access' || !payload.sub) {
      next(new HttpError(401, 'INVALID_TOKEN', 'Access token is invalid.'));
      return;
    }
    const user = db.read((state) => state.users.find((u) => u.id === payload.sub && u.shopId === payload.shopId));
    if (!user || !user.isActive) {
      next(new HttpError(401, 'ACCOUNT_INACTIVE', 'Account not found or deactivated.'));
      return;
    }
    req.auth = sanitizeUser(user);
    next();
  } catch {
    next(new HttpError(401, 'TOKEN_EXPIRED', 'Access token expired or invalid.'));
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new HttpError(401, 'UNAUTHORIZED', 'Authentication required.'));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(
        new HttpError(
          403,
          'FORBIDDEN',
          `This action requires one of the following roles: ${roles.join(', ')}.`
        )
      );
      return;
    }
    next();
  };
}

export function isDemoLoginEnabled(): boolean {
  if (process.env.ALLOW_DEMO_LOGIN === 'false') return false;
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_LOGIN !== 'true') {
    return false;
  }
  return true;
}

export function getDevSeedPassword(): string {
  const envPass = process.env.SEED_DEMO_PASSWORD?.trim();
  if (envPass) return envPass;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Development seed credentials are disabled in production.');
  }
  // Derive a repeatable dev-only password from the server's dev refresh secret so
  // no credential literal is stored in source code or plaintext files.
  const digest = crypto
    .createHmac('sha256', REFRESH_SECRET)
    .update('smart-retail-dev-seed-account')
    .digest('base64url')
    .slice(0, 14);
  return `Dev-${digest}!`;
}
