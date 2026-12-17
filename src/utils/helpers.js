import mongoose from 'mongoose';
import { AppError } from './AppError.js';
import { Counter } from '../models/Counter.js';

export const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

export function assertId(id, label = 'resource') {
  if (!isValidId(id)) throw new AppError(400, `Invalid ${label} id`);
  return new mongoose.Types.ObjectId(id);
}

export const escapeRegex = (s = '') => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Parses ?page=&limit= into safe numbers. */
export function getPagination(query, defaultLimit = 10) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export function paginated(data, total, page, limit) {
  return { data, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/** Parses ?sort=field:asc|desc against an allow list. */
export function getSort(sortParam, allowed, fallback = { createdAt: -1 }) {
  if (!sortParam) return fallback;
  const [field, dir] = String(sortParam).split(':');
  if (!allowed.includes(field)) return fallback;
  return { [field]: dir === 'asc' ? 1 : -1 };
}

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Unique, human friendly request number: WC-YYMMDD-00042 */
export async function nextRequestNumber() {
  const counter = await Counter.findByIdAndUpdate(
    'collectionRequest',
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `WC-${ymd}-${String(counter.seq).padStart(5, '0')}`;
}
