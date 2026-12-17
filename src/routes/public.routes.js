import { Router } from 'express';
import { Category } from '../models/Category.js';
import { Area } from '../models/Area.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { assertId } from '../utils/helpers.js';

const router = Router();

// Only ACTIVE categories are exposed publicly
router.get('/categories', async (_req, res) => {
  const data = await Category.find({ isActive: true }).sort({ name: 1 }).lean();
  res.json({ success: true, data });
});

router.get('/categories/:id', async (req, res) => {
  const cat = await Category.findOne({ _id: assertId(req.params.id, 'category'), isActive: true }).lean();
  if (!cat) throw new AppError(404, 'Category not found');
  res.json({ success: true, data: cat });
});

router.get('/areas', async (_req, res) => {
  const data = await Area.find({ isActive: true }).sort({ city: 1, name: 1 }).lean();
  res.json({ success: true, data });
});

// Real impact figures for the home page (aggregated from actual records)
router.get('/impact', async (_req, res) => {
  const [agg] = await CollectionRequest.aggregate([
    { $match: { status: { $in: ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED'] } } },
    { $unwind: '$items' },
    {
      $group: {
        _id: null,
        collected: { $sum: { $ifNull: ['$items.actualWeight', 0] } },
        recycled: { $sum: { $ifNull: ['$items.recyclableWeight', 0] } },
        requests: { $addToSet: '$_id' },
      },
    },
    { $project: { _id: 0, collected: 1, recycled: 1, pickups: { $size: '$requests' } } },
  ]);
  const [customers, areas, categories] = await Promise.all([
    User.countDocuments({ role: 'customer' }),
    Area.countDocuments({ isActive: true }),
    Category.countDocuments({ isActive: true }),
  ]);
  res.json({
    success: true,
    data: { collected: agg?.collected || 0, recycled: agg?.recycled || 0, pickups: agg?.pickups || 0, customers, areas, categories },
  });
});

export default router;
