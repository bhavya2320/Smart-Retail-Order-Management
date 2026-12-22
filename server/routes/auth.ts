import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import {
  authenticate,
  clearRefreshCookie,
  getDevSeedPassword,
  hashPassword,
  isDemoLoginEnabled,
  issueRefreshToken,
  readCookie,
  REFRESH_COOKIE_NAME,
  requireRoles,
  setRefreshCookie,
  sha256,
  signAccessToken,
  verifyCsrfForCookieRoute,
  verifyPassword,
  verifyRefreshTokenString,
  type AuthenticatedRequest,
} from '../auth.ts';
import { appendAuditLog, db, generateId, HttpError, sanitizeUser } from '../db.ts';
import {
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CURRENCY_CODE,
  DEFAULT_GST_RATES,
  getCountryByIso2,
  isSupportedCountryCode,
  isSupportedCurrency,
  resolveCountry,
} from '../../shared/countries.ts';
import {
  splitPhoneInput,
  validateAndFormatPhone,
  validateGstin,
  validateIndianPinCode,
} from '../../shared/localization.ts';
import type { Shop, UserRole } from '../../shared/types.ts';

export const authRouter = Router();

const registerSchema = z.object({
  shopName: z.string().trim().min(2).max(100),
  ownerName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(120),
  countryCode: z.string().trim().min(2).max(3).optional(),
  phone: z.string().trim().max(30).optional(),
  phoneCountryCode: z.string().trim().min(2).max(3).optional(),
  phoneNationalNumber: z.string().trim().max(25).optional(),
  currency: z.string().trim().min(3).max(5).optional(),
  currencyManualOverride: z.boolean().optional(),
  state: z.string().trim().max(80).optional(),
  gstRegistered: z.boolean().optional(),
  gstin: z.string().trim().max(20).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional(),
});

const demoLoginSchema = z.object({
  role: z.enum(['owner', 'sales', 'dispatch']),
  shopId: z.string().trim().min(1).max(80).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(120),
});

authRouter.post('/register', async (req, res: Response, next: NextFunction) => {
  try {
    const parsed = registerSchema.parse(req.body);
    const email = parsed.email.toLowerCase();
    const result = await db.transaction((state) => {
      const existing = state.users.find((u) => u.email.toLowerCase() === email);
      if (existing) {
        throw new HttpError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      }
      const now = new Date().toISOString();
      const shopId = generateId('shop');
      const requestedCountryCode = (parsed.countryCode || DEFAULT_COUNTRY_CODE).toUpperCase();
      if (!isSupportedCountryCode(requestedCountryCode)) {
        throw new HttpError(400, 'UNSUPPORTED_COUNTRY', `Country code "${requestedCountryCode}" is not supported.`);
      }
      const country = resolveCountry(requestedCountryCode);
      const requestedCurrency = (parsed.currency || country.currencyCode || DEFAULT_CURRENCY_CODE).toUpperCase();
      if (!isSupportedCurrency(requestedCurrency)) {
        throw new HttpError(400, 'UNSUPPORTED_CURRENCY', `Currency "${requestedCurrency}" is not supported.`);
      }
      const cleanGstin = (parsed.gstin || '').trim().toUpperCase();
      if (cleanGstin && country.iso2 === 'IN' && !validateGstin(cleanGstin)) {
        throw new HttpError(400, 'INVALID_GSTIN', 'Enter a valid 15-character GSTIN.');
      }

      let formattedPhone = parsed.phone || '';
      let phoneCountryCode = (parsed.phoneCountryCode || country.iso2).toUpperCase();
      let phoneCallingCode = getCountryByIso2(phoneCountryCode)?.callingCode || country.callingCode;
      let phoneNationalNumber = parsed.phoneNationalNumber || '';
      if (parsed.phoneNationalNumber || parsed.phone) {
        const phoneCheck = validateAndFormatPhone(
          parsed.phoneNationalNumber || parsed.phone || '',
          phoneCountryCode
        );
        if (parsed.phoneNationalNumber && !phoneCheck.valid) {
          throw new HttpError(400, 'INVALID_PHONE', phoneCheck.error || 'Enter a valid phone number.');
        }
        if (phoneCheck.valid) {
          formattedPhone = phoneCheck.e164;
          phoneCountryCode = phoneCheck.countryCode;
          phoneCallingCode = phoneCheck.callingCode;
          phoneNationalNumber = phoneCheck.nationalNumber;
        } else if (parsed.phone) {
          const split = splitPhoneInput(parsed.phone, country.iso2);
          phoneCountryCode = split.countryCode;
          phoneCallingCode = split.callingCode;
          phoneNationalNumber = split.nationalNumber;
        }
      }

      const shop: Shop = {
        id: shopId,
        name: parsed.shopName,
        code: parsed.shopName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SHOP',
        address: '',
        state: parsed.state || undefined,
        countryCode: country.iso2,
        countryName: country.name,
        callingCode: country.callingCode,
        phone: formattedPhone,
        phoneCountryCode,
        phoneNationalNumber: phoneNationalNumber || undefined,
        email,
        currency: requestedCurrency,
        currencyManualOverride: Boolean(parsed.currencyManualOverride ?? (requestedCurrency !== country.currencyCode)),
        locale: country.defaultLocale,
        timezone: country.defaultTimezone,
        dateFormat: country.defaultDateFormat,
        taxRatePercent: country.iso2 === 'IN' ? 18 : 8,
        gstEnabled: country.iso2 === 'IN' ? Boolean(parsed.gstRegistered) : false,
        gstRegistered: country.iso2 === 'IN' ? Boolean(parsed.gstRegistered) : false,
        gstin: cleanGstin || undefined,
        gstRates: [...DEFAULT_GST_RATES],
        invoicePrefix: country.iso2 === 'IN' ? 'INV/24-25/' : 'INV-',
        nextInvoiceNumber: 1,
        maxSalesDiscountPercent: 10,
        maxOwnerDiscountPercent: 50,
        reservationExpiryHours: 24,
        lowStockDefaultThreshold: 8,
        createdAt: now,
        updatedAt: now,
      };
      state.shops.push(shop);

      const user = {
        id: generateId('usr'),
        shopId,
        name: parsed.ownerName,
        email,
        phone: formattedPhone || undefined,
        phoneCountryCode: formattedPhone ? phoneCountryCode : undefined,
        phoneCallingCode: formattedPhone ? phoneCallingCode : undefined,
        phoneNationalNumber: phoneNationalNumber || undefined,
        role: 'owner' as UserRole,
        isActive: true,
        passwordHash: hashPassword(parsed.password),
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
      };
      state.users.push(user);
      const safeUser = sanitizeUser(user);
      const accessToken = signAccessToken(safeUser);
      const { token: refreshToken } = issueRefreshToken(state, safeUser, {
        userAgent: req.headers['user-agent'],
      });
      appendAuditLog(state, {
        shopId,
        actor: safeUser,
        action: 'SHOP_REGISTERED',
        entityType: 'shop',
        entityId: shopId,
        summary: `Registered shop "${shop.name}" and owner account.`,
        requestId: (req as AuthenticatedRequest).requestId,
      });
      return { user: safeUser, shop, accessToken, refreshToken };
    });

    setRefreshCookie(req, res, result.refreshToken);
    res.status(201).json({
      success: true,
      data: {
        user: result.user,
        shop: result.shop,
        accessToken: result.accessToken,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res: Response, next: NextFunction) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const email = parsed.email.toLowerCase();
    const result = await db.transaction((state) => {
      const user = state.users.find((u) => u.email.toLowerCase() === email);
      if (!user || !verifyPassword(parsed.password, user.passwordHash)) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }
      if (!user.isActive) {
        throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated.');
      }
      user.lastLoginAt = new Date().toISOString();
      user.updatedAt = user.lastLoginAt;
      const shop = state.shops.find((s) => s.id === user.shopId);
      if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop record missing.');
      const safeUser = sanitizeUser(user);
      const accessToken = signAccessToken(safeUser);
      const { token: refreshToken } = issueRefreshToken(state, safeUser, {
        userAgent: req.headers['user-agent'],
      });
      appendAuditLog(state, {
        shopId: shop.id,
        actor: safeUser,
        action: 'USER_LOGIN',
        entityType: 'user',
        entityId: safeUser.id,
        summary: `${safeUser.name} signed in.`,
        requestId: (req as AuthenticatedRequest).requestId,
      });
      return { user: safeUser, shop, accessToken, refreshToken };
    });

    setRefreshCookie(req, res, result.refreshToken, parsed.rememberMe ?? true);
    res.json({
      success: true,
      data: {
        user: result.user,
        shop: result.shop,
        accessToken: result.accessToken,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/demo-login', async (req, res: Response, next: NextFunction) => {
  try {
    if (!isDemoLoginEnabled()) {
      throw new HttpError(403, 'DEMO_DISABLED', 'Development quick sign-in is disabled in this environment.');
    }
    const parsed = demoLoginSchema.parse(req.body);
    const result = await db.transaction((state) => {
      const targetShop = parsed.shopId
        ? state.shops.find((s) => s.id === parsed.shopId && s.isDemoSeed)
        : state.shops.find((s) => s.id === 'shop_urban_essentials' && s.isDemoSeed) ||
          state.shops.find((s) => s.isDemoSeed);
      if (!targetShop) {
        throw new HttpError(404, 'DEMO_SHOP_MISSING', 'Selected development store was not found.');
      }
      const user = state.users.find(
        (u) => u.shopId === targetShop.id && u.isDemoSeed && u.role === parsed.role && u.isActive
      );
      if (!user) {
        throw new HttpError(404, 'DEMO_USER_MISSING', `No development account found for role ${parsed.role} in ${targetShop.name}.`);
      }
      user.lastLoginAt = new Date().toISOString();
      const shop = targetShop;
      const safeUser = sanitizeUser(user);
      const accessToken = signAccessToken(safeUser);
      const { token: refreshToken } = issueRefreshToken(state, safeUser, {
        userAgent: req.headers['user-agent'],
      });
      appendAuditLog(state, {
        shopId: shop.id,
        actor: safeUser,
        action: 'DEMO_LOGIN',
        entityType: 'user',
        entityId: safeUser.id,
        summary: `${safeUser.name} (${safeUser.role}) started a session.`,
        requestId: (req as AuthenticatedRequest).requestId,
      });
      return { user: safeUser, shop, accessToken, refreshToken };
    });

    setRefreshCookie(req, res, result.refreshToken);
    res.json({
      success: true,
      data: {
        user: result.user,
        shop: result.shop,
        accessToken: result.accessToken,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res: Response, next: NextFunction) => {
  try {
    verifyCsrfForCookieRoute(req);
    const cookieToken = readCookie(req, REFRESH_COOKIE_NAME);
    const bodyToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
    const rawToken = bodyToken || cookieToken;
    if (!rawToken) {
      throw new HttpError(401, 'NO_REFRESH_TOKEN', 'Refresh token missing.');
    }
    const payload = verifyRefreshTokenString(rawToken);
    const tokenHash = sha256(rawToken);

    const result = await db.transaction((state) => {
      const record = state.refreshTokens.find((t) => t.id === payload.jti);
      if (!record || record.tokenHash !== tokenHash) {
        return { error: new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session not found.') };
      }
      // Reuse detection: if already revoked, revoke entire family immediately AND commit!
      if (record.revokedAt) {
        const revokedAt = new Date().toISOString();
        for (const t of state.refreshTokens) {
          if (t.familyId === record.familyId && !t.revokedAt) {
            t.revokedAt = revokedAt;
          }
        }
        return { error: new HttpError(401, 'TOKEN_REUSED', 'Refresh token reuse detected. Session revoked.') };
      }
      if (new Date(record.expiresAt).getTime() < Date.now()) {
        record.revokedAt = new Date().toISOString();
        return { error: new HttpError(401, 'REFRESH_EXPIRED', 'Refresh token expired.') };
      }
      const user = state.users.find((u) => u.id === record.userId && u.shopId === record.shopId);
      if (!user || !user.isActive) {
        return { error: new HttpError(401, 'ACCOUNT_INACTIVE', 'Account not found or deactivated.') };
      }
      const shop = state.shops.find((s) => s.id === user.shopId);
      if (!shop) return { error: new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.') };

      const safeUser = sanitizeUser(user);
      const { token: newRefreshToken, record: newRecord } = issueRefreshToken(state, safeUser, {
        familyId: record.familyId,
        userAgent: req.headers['user-agent'],
      });
      record.revokedAt = new Date().toISOString();
      record.replacedById = newRecord.id;
      const accessToken = signAccessToken(safeUser);
      return { user: safeUser, shop, accessToken, refreshToken: newRefreshToken };
    });

    if ('error' in result) {
      throw result.error;
    }

    setRefreshCookie(req, res, result.refreshToken);
    res.json({
      success: true,
      data: {
        user: result.user,
        shop: result.shop,
        accessToken: result.accessToken,
      },
    });
  } catch (err) {
    clearRefreshCookie(req, res);
    next(err);
  }
});

authRouter.post('/logout', async (req, res: Response, next: NextFunction) => {
  try {
    const cookieToken = readCookie(req, REFRESH_COOKIE_NAME);
    const bodyToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
    const rawToken = bodyToken || cookieToken;
    if (rawToken) {
      await db.transaction((state) => {
        const hash = sha256(rawToken);
        const match = state.refreshTokens.find((t) => t.tokenHash === hash);
        if (match) {
          for (const t of state.refreshTokens) {
            if (t.familyId === match.familyId && !t.revokedAt) {
              t.revokedAt = new Date().toISOString();
            }
          }
        }
      });
    }
    clearRefreshCookie(req, res);
    res.json({ success: true, data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticate, (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.auth!;
    const shop = db.read((state) => state.shops.find((s) => s.id === user.shopId));
    if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');
    res.json({ success: true, data: { user, shop, demoLoginEnabled: isDemoLoginEnabled() } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/change-password', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = changePasswordSchema.parse(req.body);
    const authUser = req.auth!;
    await db.transaction((state) => {
      const user = state.users.find((u) => u.id === authUser.id && u.shopId === authUser.shopId);
      if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
      if (!verifyPassword(parsed.currentPassword, user.passwordHash)) {
        throw new HttpError(400, 'WRONG_PASSWORD', 'Current password is incorrect.');
      }
      user.passwordHash = hashPassword(parsed.newPassword);
      user.updatedAt = new Date().toISOString();
      // Revoke all refresh tokens for this user on password change
      for (const t of state.refreshTokens) {
        if (t.userId === user.id && !t.revokedAt) {
          t.revokedAt = user.updatedAt;
        }
      }
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'PASSWORD_CHANGED',
        entityType: 'user',
        entityId: authUser.id,
        summary: `${authUser.name} updated their account password.`,
        requestId: req.requestId,
      });
    });
    clearRefreshCookie(req, res);
    res.json({ success: true, data: { updated: true } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/demo-status', (_req, res: Response) => {
  res.json({ success: true, data: { demoLoginEnabled: isDemoLoginEnabled() } });
});

// Development-only cache: all seeded accounts normally share one bcrypt hash, so
// verifying it once avoids a multi-second bcrypt storm on every login-screen load.
const devHashVerificationCache = new Map<string, boolean>();

function isKnownDevHash(hash: string, devPassword: string): boolean {
  const cached = devHashVerificationCache.get(hash);
  if (cached !== undefined) return cached;
  const valid = verifyPassword(devPassword, hash);
  if (devHashVerificationCache.size >= 100) devHashVerificationCache.clear();
  devHashVerificationCache.set(hash, valid);
  return valid;
}

interface DemoAccountsStore {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  scenario: string;
  description: string;
  accounts: Array<{ role: UserRole; label: string; name: string; email: string; password: string }>;
}

authRouter.get('/demo-accounts', async (_req, res: Response, next: NextFunction) => {
  try {
    if (!isDemoLoginEnabled()) {
      throw new HttpError(403, 'DEMO_DISABLED', 'Demo accounts are disabled in this environment.');
    }
    if (process.env.NODE_ENV === 'production' && !process.env.SEED_DEMO_PASSWORD?.trim()) {
      throw new HttpError(
        503,
        'DEMO_PASSWORD_NOT_CONFIGURED',
        'Demo mode requires SEED_DEMO_PASSWORD to be configured in production.'
      );
    }
    const devPassword = getDevSeedPassword();
    const roleLabels: Record<UserRole, string> = {
      owner: 'Shop Owner',
      sales: 'Sales Staff',
      dispatch: 'Dispatch Staff',
    };
    const roles: UserRole[] = ['owner', 'sales', 'dispatch'];

    // Read-only check first: only pay for a write transaction when a hash is actually stale.
    const staleUserIds = new Set(
      db.read((state) =>
        state.users
          .filter(
            (u) =>
              u.isDemoSeed &&
              u.isActive &&
              roles.includes(u.role) &&
              !isKnownDevHash(u.passwordHash, devPassword)
          )
          .map((u) => u.id)
      )
    );
    if (staleUserIds.size > 0) {
      const freshHash = hashPassword(devPassword);
      await db.transaction((state) => {
        for (const user of state.users) {
          if (!staleUserIds.has(user.id)) continue;
          user.passwordHash = freshHash;
          user.updatedAt = new Date().toISOString();
        }
      });
      devHashVerificationCache.set(freshHash, true);
    }

    const payload = db.read((state) => {
      const demoShops = state.shops.filter((s) => s.isDemoSeed);
      const stores: DemoAccountsStore[] = demoShops.map((shop) => {
        const accounts: DemoAccountsStore['accounts'] = [];
        for (const role of roles) {
          const user = state.users.find(
            (u) => u.shopId === shop.id && u.isDemoSeed && u.role === role && u.isActive
          );
          if (!user) continue;
          accounts.push({
            role,
            label: roleLabels[role],
            name: user.name,
            email: user.email,
            password: devPassword,
          });
        }
        return {
          id: shop.id,
          name: shop.name,
          code: shop.code,
          city: shop.city || '',
          state: shop.state || '',
          scenario: shop.demoScenario || 'General Retail',
          description: shop.description || '',
          accounts,
        };
      });
      const primaryStore = stores.find((s) => s.id === 'shop_urban_essentials') || stores[0];
      return {
        enabled: stores.some((s) => s.accounts.length > 0),
        workspaceName: primaryStore?.name || '',
        accounts: primaryStore?.accounts || [],
        stores,
      };
    });
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
});

export const usersRouter = Router();
usersRouter.use(authenticate);

const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  phone: z.string().trim().max(30).optional(),
  phoneCountryCode: z.string().trim().min(2).max(3).optional(),
  phoneNationalNumber: z.string().trim().max(25).optional(),
  role: z.enum(['owner', 'sales', 'dispatch']),
  password: z.string().min(8).max(120),
});

const updateStaffSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  phoneCountryCode: z.string().trim().min(2).max(3).optional(),
  phoneNationalNumber: z.string().trim().max(25).optional(),
  role: z.enum(['owner', 'sales', 'dispatch']).optional(),
  isActive: z.boolean().optional(),
});

usersRouter.get('/', requireRoles('owner'), (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const users = db.read((state) =>
    state.users.filter((u) => u.shopId === shopId).map((u) => sanitizeUser(u))
  );
  res.json({ success: true, data: users });
});

usersRouter.post('/', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = createStaffSchema.parse(req.body);
    const authUser = req.auth!;
    const email = parsed.email.toLowerCase();
    const created = await db.transaction((state) => {
      if (state.users.some((u) => u.email.toLowerCase() === email)) {
        throw new HttpError(409, 'EMAIL_EXISTS', 'A user with this email already exists.');
      }
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      let phone = parsed.phone || undefined;
      let phoneCountryCode = parsed.phoneCountryCode?.toUpperCase() || shop?.countryCode || DEFAULT_COUNTRY_CODE;
      let phoneCallingCode = getCountryByIso2(phoneCountryCode)?.callingCode || '+91';
      let phoneNationalNumber = parsed.phoneNationalNumber || undefined;
      if (parsed.phoneNationalNumber) {
        const check = validateAndFormatPhone(parsed.phoneNationalNumber, phoneCountryCode);
        if (!check.valid) throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
        phone = check.e164;
        phoneCountryCode = check.countryCode;
        phoneCallingCode = check.callingCode;
        phoneNationalNumber = check.nationalNumber;
      } else if (parsed.phone) {
        const split = splitPhoneInput(parsed.phone, phoneCountryCode);
        phoneCountryCode = split.countryCode;
        phoneCallingCode = split.callingCode;
        phoneNationalNumber = split.nationalNumber || undefined;
      }
      const now = new Date().toISOString();
      const user = {
        id: generateId('usr'),
        shopId: authUser.shopId,
        name: parsed.name,
        email,
        phone,
        phoneCountryCode: phone ? phoneCountryCode : undefined,
        phoneCallingCode: phone ? phoneCallingCode : undefined,
        phoneNationalNumber,
        role: parsed.role,
        isActive: true,
        passwordHash: hashPassword(parsed.password),
        createdAt: now,
        updatedAt: now,
      };
      state.users.push(user);
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'STAFF_CREATED',
        entityType: 'user',
        entityId: user.id,
        summary: `Created ${parsed.role} account for ${user.name} (${user.email}).`,
        requestId: req.requestId,
      });
      return sanitizeUser(user);
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

usersRouter.patch('/me', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        phone: z.string().trim().max(30).optional(),
        phoneCountryCode: z.string().trim().min(2).max(3).optional(),
        phoneNationalNumber: z.string().trim().max(25).optional(),
      })
      .parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const user = state.users.find((u) => u.id === authUser.id && u.shopId === authUser.shopId);
      if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      if (parsed.name) user.name = parsed.name;
      if (parsed.phoneNationalNumber !== undefined) {
        if (!parsed.phoneNationalNumber.trim()) {
          user.phone = undefined;
          user.phoneNationalNumber = undefined;
        } else {
          const cc = parsed.phoneCountryCode?.toUpperCase() || user.phoneCountryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE;
          const check = validateAndFormatPhone(parsed.phoneNationalNumber, cc);
          if (!check.valid) throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
          user.phone = check.e164;
          user.phoneCountryCode = check.countryCode;
          user.phoneCallingCode = check.callingCode;
          user.phoneNationalNumber = check.nationalNumber;
        }
      } else if (parsed.phone !== undefined) {
        user.phone = parsed.phone || undefined;
      }
      user.updatedAt = new Date().toISOString();
      return sanitizeUser(user);
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

usersRouter.patch('/:id', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updateStaffSchema.parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const user = state.users.find((u) => u.id === req.params.id && u.shopId === authUser.shopId);
      if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'Staff member not found.');
      if (user.id === authUser.id && parsed.isActive === false) {
        throw new HttpError(400, 'CANNOT_DISABLE_SELF', 'You cannot deactivate your own account.');
      }
      if (user.id === authUser.id && parsed.role && parsed.role !== 'owner') {
        throw new HttpError(400, 'CANNOT_DEMOTE_SELF', 'You cannot remove your own owner role.');
      }
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      if (parsed.name !== undefined) user.name = parsed.name;
      if (parsed.phoneNationalNumber !== undefined) {
        if (!parsed.phoneNationalNumber.trim()) {
          user.phone = undefined;
          user.phoneNationalNumber = undefined;
        } else {
          const cc = parsed.phoneCountryCode?.toUpperCase() || user.phoneCountryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE;
          const check = validateAndFormatPhone(parsed.phoneNationalNumber, cc);
          if (!check.valid) throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
          user.phone = check.e164;
          user.phoneCountryCode = check.countryCode;
          user.phoneCallingCode = check.callingCode;
          user.phoneNationalNumber = check.nationalNumber;
        }
      } else if (parsed.phone !== undefined) {
        user.phone = parsed.phone;
      }
      if (parsed.role !== undefined) user.role = parsed.role;
      if (parsed.isActive !== undefined) {
        user.isActive = parsed.isActive;
        if (!parsed.isActive) {
          for (const t of state.refreshTokens) {
            if (t.userId === user.id && !t.revokedAt) t.revokedAt = new Date().toISOString();
          }
        }
      }
      user.updatedAt = new Date().toISOString();
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'STAFF_UPDATED',
        entityType: 'user',
        entityId: user.id,
        summary: `Updated account ${user.name} (role: ${user.role}, active: ${user.isActive}).`,
        requestId: req.requestId,
      });
      return sanitizeUser(user);
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const shopsRouter = Router();
shopsRouter.use(authenticate);

shopsRouter.get('/current', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shop = db.read((state) => state.shops.find((s) => s.id === req.auth!.shopId));
    if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');
    res.json({ success: true, data: shop });
  } catch (err) {
    next(err);
  }
});

const updateShopSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  address: z.string().trim().max(240).optional(),
  city: z.string().trim().max(80).optional(),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(20).optional(),
  countryCode: z.string().trim().min(2).max(3).optional(),
  countryName: z.string().trim().min(2).max(80).optional(),
  callingCode: z.string().trim().min(1).max(8).optional(),
  phone: z.string().trim().max(30).optional(),
  phoneCountryCode: z.string().trim().min(2).max(3).optional(),
  phoneNationalNumber: z.string().trim().max(25).optional(),
  email: z.string().trim().email().max(120).optional(),
  currency: z.string().trim().min(3).max(5).optional(),
  currencyManualOverride: z.boolean().optional(),
  locale: z.string().trim().min(2).max(20).optional(),
  timezone: z.string().trim().min(2).max(60).optional(),
  dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
  taxRatePercent: z.number().min(0).max(50).optional(),
  gstEnabled: z.boolean().optional(),
  gstRegistered: z.boolean().optional(),
  gstin: z.string().trim().max(20).optional(),
  gstRates: z.array(z.number().min(0).max(50)).max(10).optional(),
  invoicePrefix: z.string().trim().max(30).optional(),
  maxSalesDiscountPercent: z.number().min(0).max(50).optional(),
  maxOwnerDiscountPercent: z.number().min(0).max(100).optional(),
  reservationExpiryHours: z.number().int().min(1).max(720).optional(),
  lowStockDefaultThreshold: z.number().int().min(0).max(5000).optional(),
});

shopsRouter.patch('/current', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updateShopSchema.parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');

      const nextCountryCode = parsed.countryCode ? parsed.countryCode.toUpperCase() : shop.countryCode;
      if (parsed.countryCode && !isSupportedCountryCode(nextCountryCode)) {
        throw new HttpError(400, 'UNSUPPORTED_COUNTRY', `Country code "${nextCountryCode}" is not supported.`);
      }
      const country = resolveCountry(nextCountryCode);

      if (parsed.currency && !isSupportedCurrency(parsed.currency)) {
        throw new HttpError(400, 'UNSUPPORTED_CURRENCY', `Currency "${parsed.currency}" is not supported.`);
      }
      if (parsed.postalCode && nextCountryCode === 'IN' && !validateIndianPinCode(parsed.postalCode)) {
        throw new HttpError(400, 'INVALID_PIN_CODE', 'Enter a valid 6-digit Indian PIN code.');
      }
      if (parsed.gstin !== undefined) {
        const cleanGstin = parsed.gstin.trim().toUpperCase();
        if (cleanGstin && nextCountryCode === 'IN' && !validateGstin(cleanGstin)) {
          throw new HttpError(400, 'INVALID_GSTIN', 'Enter a valid 15-character Indian GSTIN.');
        }
        shop.gstin = cleanGstin || undefined;
      }

      if (parsed.phoneNationalNumber !== undefined) {
        if (!parsed.phoneNationalNumber.trim()) {
          shop.phone = '';
          shop.phoneNationalNumber = undefined;
        } else {
          const pcc = parsed.phoneCountryCode?.toUpperCase() || shop.phoneCountryCode || nextCountryCode;
          const check = validateAndFormatPhone(parsed.phoneNationalNumber, pcc);
          if (!check.valid) throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
          shop.phone = check.e164;
          shop.phoneCountryCode = check.countryCode;
          shop.phoneNationalNumber = check.nationalNumber;
        }
      } else if (parsed.phone !== undefined) {
        shop.phone = parsed.phone;
      }

      const patch: Partial<Shop> = { ...parsed };
      delete patch.gstin;
      delete patch.phone;
      delete patch.phoneCountryCode;
      delete patch.phoneNationalNumber;

      if (parsed.countryCode) {
        patch.countryCode = country.iso2;
        patch.countryName = parsed.countryName || country.name;
        patch.callingCode = parsed.callingCode || country.callingCode;
        // Preserve manually overridden currency unless caller explicitly passed a currency
        if (!parsed.currency && !shop.currencyManualOverride) {
          patch.currency = country.currencyCode;
        }
        if (!parsed.locale) patch.locale = country.defaultLocale;
        if (!parsed.dateFormat) patch.dateFormat = country.defaultDateFormat;
        if (!parsed.timezone) patch.timezone = country.defaultTimezone;
      }
      if (parsed.currency) {
        patch.currency = parsed.currency.toUpperCase();
        if (parsed.currencyManualOverride !== undefined) {
          patch.currencyManualOverride = parsed.currencyManualOverride;
        } else {
          patch.currencyManualOverride = patch.currency !== country.currencyCode;
        }
      }

      Object.assign(shop, patch, { updatedAt: new Date().toISOString() });
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'SHOP_UPDATED',
        entityType: 'shop',
        entityId: shop.id,
        summary: `Updated shop settings for ${shop.name}.`,
        metadata: parsed,
        requestId: req.requestId,
      });
      return shop;
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});
