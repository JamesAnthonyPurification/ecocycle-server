import { Router } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { operatorCreateSchema, operatorUpdateSchema } from '../utils/schemas.js';
import { createAccountWithRole } from '../config/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, getSort, paginated } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken, requireRole('admin'));

const operatorStatsPipeline = (match) => [
  { $match: match },
  {
    $group: {
      _id: '$operator.id',
      assigned: { $sum: 1 },
      active: { $sum: { $cond: [{ $in: ['$status', ['APPROVED', 'SCHEDULED']] }, 1, 0] } },
      completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
      collectedKg: {
        $sum: {
          $reduce: { input: '$items', initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.actualWeight', 0] }] } },
        },
      },
    },
  },
];

// Active operators for the "assign operator" dropdown
router.get('/active', async (_req, res) => {
  const ops = await User.find({ role: 'operator', isActive: { $ne: false } }).select('name email phone image').sort({ name: 1 }).lean();
  const stats = await CollectionRequest.aggregate(operatorStatsPipeline({ 'operator.id': { $in: ops.map((o) => o._id) } }));
  const map = Object.fromEntries(stats.map((s) => [String(s._id), s]));
  res.json({ success: true, data: ops.map((o) => ({ ...o, activeJobs: map[String(o._id)]?.active || 0 })) });
});

router.get('/', async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { role: 'operator' };
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search), $options: 'i' };
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
  }
  if (req.query.status === 'active') filter.isActive = { $ne: false };
  if (req.query.status === 'inactive') filter.isActive = false;
  const sort = getSort(req.query.sort, ['name', 'createdAt']);
  const [ops, total] = await Promise.all([
    User.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  const stats = await CollectionRequest.aggregate(operatorStatsPipeline({ 'operator.id': { $in: ops.map((o) => o._id) } }));
  const map = Object.fromEntries(stats.map((s) => [String(s._id), s]));
  const data = ops.map((o) => ({
    ...o,
    isActive: o.isActive !== false,
    stats: { assigned: map[String(o._id)]?.assigned || 0, completed: map[String(o._id)]?.completed || 0, collectedKg: map[String(o._id)]?.collectedKg || 0 },
  }));
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.get('/:id', async (req, res) => {
  const id = assertId(req.params.id, 'operator');
  const op = await User.findOne({ _id: id, role: 'operator' }).lean();
  if (!op) throw new AppError(404, 'Operator not found');
  const [requests, [stats], statusDist] = await Promise.all([
    CollectionRequest.find({ 'operator.id': id })
      .select('requestNumber customer.name pickup.areaName pickup.preferredDate status paymentStatus finalFee estimatedFee createdAt')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    CollectionRequest.aggregate(operatorStatsPipeline({ 'operator.id': id })),
    CollectionRequest.aggregate([{ $match: { 'operator.id': id } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  res.json({
    success: true,
    data: {
      operator: { ...op, isActive: op.isActive !== false },
      stats: stats || { assigned: 0, active: 0, completed: 0, collectedKg: 0 },
      statusDistribution: statusDist.map((s) => ({ status: s._id, count: s.count })),
      requests,
    },
  });
});

router.post('/', validate(operatorCreateSchema), async (req, res) => {
  const { name, email, phone, password, image } = req.body;
  if (await User.exists({ email })) throw new AppError(409, 'A user with this email already exists');
  const userId = await createAccountWithRole({ name, email, phone, password, image });
  // Role is set server-side only - it can never come from user input
  await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: { role: 'operator', isActive: true, phone } });
  const op = await User.findById(userId).lean();
  res.status(201).json({ success: true, message: 'Operator account created', data: op });
});

router.patch('/:id', validate(operatorUpdateSchema), async (req, res) => {
  const id = assertId(req.params.id, 'operator');
  const update = { ...req.body, updatedAt: new Date() };
  if (update.image === '') delete update.image;
  const op = await User.findOneAndUpdate({ _id: id, role: 'operator' }, { $set: update }, { new: true }).lean();
  if (!op) throw new AppError(404, 'Operator not found');
  if (req.body.isActive === false) {
    // Revoke live sessions of a deactivated operator
    await mongoose.connection.db.collection('session').deleteMany({ userId: { $in: [id, String(id)] } });
  }
  res.json({ success: true, message: 'Operator updated', data: op });
});

router.delete('/:id', async (req, res) => {
  const id = assertId(req.params.id, 'operator');
  const op = await User.findOne({ _id: id, role: 'operator' });
  if (!op) throw new AppError(404, 'Operator not found');
  if (await CollectionRequest.exists({ 'operator.id': id })) {
    throw new AppError(409, 'This operator has collection records. Deactivate the account instead.');
  }
  const db = mongoose.connection.db;
  const byUser = { userId: { $in: [id, String(id)] } };
  await Promise.all([db.collection('account').deleteMany(byUser), db.collection('session').deleteMany(byUser)]);
  await User.deleteOne({ _id: id });
  res.json({ success: true, message: 'Operator deleted' });
});

export default router;
