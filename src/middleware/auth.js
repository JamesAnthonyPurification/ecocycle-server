import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { isValidId } from '../utils/helpers.js';

// Public keys published by Better Auth's JWT plugin (cached + auto-refreshed by jose)
const JWKS = createRemoteJWKSet(new URL(`${env.CLIENT_URL}/api/auth/jwks`));

/**
 * Verifies `Authorization: Bearer <jwt>` issued by Better Auth.
 * Signature, issuer, audience and expiry are checked, then the user is re-loaded
 * from MongoDB so role changes / deactivation take effect immediately.
 */
export async function verifyToken(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return next(new AppError(401, 'Authentication required'));
  }

  let payload;
  try {
    ({ payload } = await jwtVerify(token, JWKS, {
      issuer: env.CLIENT_URL,
      audience: env.CLIENT_URL,
    }));
  } catch (err) {
    const msg = err?.code === 'ERR_JWT_EXPIRED' ? 'Session token expired' : 'Invalid authentication token';
    return next(new AppError(401, msg));
  }

  if (!payload.sub || !isValidId(payload.sub)) return next(new AppError(401, 'Invalid token subject'));

  const user = await User.findById(payload.sub).lean();
  if (!user) return next(new AppError(401, 'User no longer exists'));
  if (user.isActive === false) return next(new AppError(403, 'Your account has been deactivated'));

  req.user = {
    id: String(user._id),
    _id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    image: user.image || '',
    role: user.role || 'customer',
  };
  next();
}

/** Role guard, e.g. requireRole('admin') or requireRole('admin', 'operator') */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'Authentication required'));
    if (!roles.includes(req.user.role)) {
      return next(new AppError(403, 'You do not have permission to perform this action'));
    }
    next();
  };
