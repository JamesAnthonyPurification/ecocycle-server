import { Router } from 'express';
import { RecyclingCenter } from '../models/RecyclingCenter.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { centerSchema, centerUpdateSchema } from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, paginated } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken);

// Active centers: used by Operators when recording recycling
router.get('/active', requireRole('admin', 'operator'), async (_req, res) => {
  const data = await RecyclingCenter.find({ isActive: true }).sort({ name: 1 }).lean();
  res.json({ success: true, data });
});

router.get('/', requireRole('admin'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search), $options: 'i' };
    filter.$or = [{ name: rx }, { city: rx }];
  }
  if (req.query.status === 'active') filter.isActive = true;
  if (req.query.status === 'inactive') filter.isActive = false;
  const [data, total] = await Promise.all([
    RecyclingCenter.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    RecyclingCenter.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.post('/', requireRole('admin'), validate(centerSchema), async (req, res) => {
  const center = await RecyclingCenter.create(req.body);
  res.status(201).json({ success: true, message: 'Recycling center created', data: center });
});

router.patch('/:id', requireRole('admin'), validate(centerUpdateSchema), async (req, res) => {
  const center = await RecyclingCenter.findByIdAndUpdate(assertId(req.params.id), req.body, { new: true, runValidators: true });
  if (!center) throw new AppError(404, 'Recycling center not found');
  res.json({ success: true, message: 'Recycling center updated', data: center });
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const id = assertId(req.params.id);
  if (await CollectionRequest.exists({ 'items.recyclingCenter.id': id })) {
    throw new AppError(409, 'This center has recycling records. Deactivate it instead.');
  }
  const center = await RecyclingCenter.findByIdAndDelete(id);
  if (!center) throw new AppError(404, 'Recycling center not found');
  res.json({ success: true, message: 'Recycling center deleted' });
});

export default router;
