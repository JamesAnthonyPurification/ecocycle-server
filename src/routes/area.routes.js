import { Router } from 'express';
import { Area } from '../models/Area.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { areaSchema, areaUpdateSchema } from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, getSort, paginated } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken, requireRole('admin'));

router.get('/', async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search), $options: 'i' };
    filter.$or = [{ name: rx }, { city: rx }];
  }
  if (req.query.status === 'active') filter.isActive = true;
  if (req.query.status === 'inactive') filter.isActive = false;
  const sort = getSort(req.query.sort, ['name', 'city', 'createdAt'], { city: 1, name: 1 });
  const [data, total] = await Promise.all([
    Area.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Area.countDocuments(filter),
  ]);
  const usage = await CollectionRequest.aggregate([
    { $match: { 'pickup.area': { $in: data.map((a) => a._id) } } },
    { $group: { _id: '$pickup.area', count: { $sum: 1 } } },
  ]);
  const usageMap = Object.fromEntries(usage.map((u) => [String(u._id), u.count]));
  res.json({ success: true, ...paginated(data.map((a) => ({ ...a, usageCount: usageMap[String(a._id)] || 0 })), total, page, limit) });
});

router.post('/', validate(areaSchema), async (req, res) => {
  const area = await Area.create(req.body);
  res.status(201).json({ success: true, message: 'Service area created', data: area });
});

router.patch('/:id', validate(areaUpdateSchema), async (req, res) => {
  const area = await Area.findByIdAndUpdate(assertId(req.params.id, 'area'), req.body, { new: true, runValidators: true });
  if (!area) throw new AppError(404, 'Area not found');
  res.json({ success: true, message: 'Service area updated', data: area });
});

router.delete('/:id', async (req, res) => {
  const id = assertId(req.params.id, 'area');
  if (await CollectionRequest.exists({ 'pickup.area': id })) {
    throw new AppError(409, 'This area has collection records. Deactivate it instead of deleting.');
  }
  const area = await Area.findByIdAndDelete(id);
  if (!area) throw new AppError(404, 'Area not found');
  res.json({ success: true, message: 'Service area deleted' });
});

export default router;
