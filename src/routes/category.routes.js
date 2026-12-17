import { Router } from 'express';
import { Category } from '../models/Category.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { categorySchema, categoryUpdateSchema } from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, getSort, paginated } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken, requireRole('admin'));

router.get('/', async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.search) filter.name = { $regex: escapeRegex(req.query.search), $options: 'i' };
  if (req.query.status === 'active') filter.isActive = true;
  if (req.query.status === 'inactive') filter.isActive = false;
  const sort = getSort(req.query.sort, ['name', 'pricePerKg', 'createdAt']);
  const [data, total] = await Promise.all([
    Category.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Category.countDocuments(filter),
  ]);
  // How many requests use each category (to decide delete vs deactivate)
  const usage = await CollectionRequest.aggregate([
    { $unwind: '$items' },
    { $match: { 'items.category': { $in: data.map((c) => c._id) } } },
    { $group: { _id: '$items.category', count: { $sum: 1 } } },
  ]);
  const usageMap = Object.fromEntries(usage.map((u) => [String(u._id), u.count]));
  res.json({ success: true, ...paginated(data.map((c) => ({ ...c, usageCount: usageMap[String(c._id)] || 0 })), total, page, limit) });
});

router.get('/:id', async (req, res) => {
  const cat = await Category.findById(assertId(req.params.id, 'category')).lean();
  if (!cat) throw new AppError(404, 'Category not found');
  const usageCount = await CollectionRequest.countDocuments({ 'items.category': cat._id });
  res.json({ success: true, data: { ...cat, usageCount } });
});

router.post('/', validate(categorySchema), async (req, res) => {
  const exists = await Category.findOne({ name: { $regex: `^${escapeRegex(req.body.name)}$`, $options: 'i' } });
  if (exists) throw new AppError(409, 'A category with this name already exists');
  const cat = await Category.create(req.body);
  res.status(201).json({ success: true, message: 'Category created', data: cat });
});

router.patch('/:id', validate(categoryUpdateSchema), async (req, res) => {
  const id = assertId(req.params.id, 'category');
  if (req.body.name) {
    const dup = await Category.findOne({ _id: { $ne: id }, name: { $regex: `^${escapeRegex(req.body.name)}$`, $options: 'i' } });
    if (dup) throw new AppError(409, 'A category with this name already exists');
  }
  // Price changes affect only NEW requests: existing requests keep their saved unit price.
  const cat = await Category.findByIdAndUpdate(id, req.body, { new: true, runValidators: true });
  if (!cat) throw new AppError(404, 'Category not found');
  res.json({ success: true, message: 'Category updated', data: cat });
});

router.delete('/:id', async (req, res) => {
  const id = assertId(req.params.id, 'category');
  const used = await CollectionRequest.exists({ 'items.category': id });
  if (used) {
    throw new AppError(409, 'This category is used in collection records. Deactivate it instead of deleting.');
  }
  const cat = await Category.findByIdAndDelete(id);
  if (!cat) throw new AppError(404, 'Category not found');
  res.json({ success: true, message: 'Category deleted' });
});

export default router;
