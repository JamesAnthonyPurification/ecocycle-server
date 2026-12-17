import { Router } from 'express';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { Category } from '../models/Category.js';
import { Area } from '../models/Area.js';
import { User } from '../models/User.js';
import { Payment } from '../models/Payment.js';
import { RecyclingCenter } from '../models/RecyclingCenter.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createRequestSchema,
  approveSchema,
  rejectSchema,
  cancelSchema,
  scheduleSchema,
  collectSchema,
  recyclingSchema,
} from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, getSort, paginated, round2, nextRequestNumber } from '../utils/helpers.js';
import { notify, notifyAdmins } from '../utils/notify.js';

const router = Router();
router.use(verifyToken);

const CANCELLABLE = ['REQUESTED', 'APPROVED', 'SCHEDULED'];
const BEFORE_COLLECTION = ['REQUESTED', 'APPROVED', 'SCHEDULED'];
const SORTABLE = ['createdAt', 'requestNumber', 'pickup.preferredDate', 'estimatedFee', 'finalFee', 'status'];

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

/** Loads a request and enforces resource ownership for the current user. */
async function loadOwned(req, id) {
  const doc = await CollectionRequest.findById(assertId(id, 'request'));
  if (!doc) throw new AppError(404, 'Collection request not found');
  const { role, id: uid } = req.user;
  if (role === 'admin') return doc;
  if (role === 'customer' && String(doc.customer.id) === uid) return doc;
  if (role === 'operator' && doc.operator?.id && String(doc.operator.id) === uid) return doc;
  throw new AppError(403, 'You do not have access to this collection request');
}

function buildListFilter(query, base = {}) {
  const filter = { ...base };
  if (query.status && query.status !== 'ALL') filter.status = query.status;
  if (query.paymentStatus && query.paymentStatus !== 'ALL') filter.paymentStatus = query.paymentStatus;
  if (query.area) filter['pickup.area'] = assertId(query.area, 'area');
  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) filter.createdAt.$gte = new Date(query.from);
    if (query.to) filter.createdAt.$lte = new Date(`${query.to}T23:59:59.999Z`);
  }
  return filter;
}

function totalWeight(items, field) {
  return round2(items.reduce((sum, it) => sum + (Number(it[field]) || 0), 0));
}

/* ------------------------------------------------------------------ */
/* CUSTOMER                                                            */
/* ------------------------------------------------------------------ */

router.post('/', requireRole('customer'), validate(createRequestSchema), async (req, res) => {
  const { items, pickup } = req.body;

  const ids = items.map((i) => i.category);
  if (new Set(ids).size !== ids.length) throw new AppError(400, 'Each waste category can only be selected once');

  // Prices are read from the DB - never trusted from the client
  const categories = await Category.find({ _id: { $in: ids }, isActive: true }).lean();
  if (categories.length !== ids.length) throw new AppError(400, 'One or more selected categories are no longer available');
  const catMap = Object.fromEntries(categories.map((c) => [String(c._id), c]));

  const area = await Area.findOne({ _id: assertId(pickup.area, 'area'), isActive: true }).lean();
  if (!area) throw new AppError(400, 'The selected area is not an active service area');

  if (pickup.preferredDate < startOfToday()) throw new AppError(400, 'Preferred pickup date cannot be in the past');

  const requestItems = items.map((i) => {
    const c = catMap[i.category];
    return {
      category: c._id,
      name: c.name,
      image: c.image,
      pricePerKg: c.pricePerKg,
      estimatedWeight: round2(i.estimatedWeight),
      description: i.description,
      wasteImage: i.wasteImage,
    };
  });
  const estimatedFee = round2(requestItems.reduce((s, i) => s + i.estimatedWeight * i.pricePerKg, 0));

  const doc = await CollectionRequest.create({
    requestNumber: await nextRequestNumber(),
    customer: { id: req.user._id, name: req.user.name, email: req.user.email, phone: req.user.phone },
    items: requestItems,
    pickup: { ...pickup, area: area._id, areaName: area.name, city: area.city },
    estimatedFee,
    status: 'REQUESTED',
    paymentStatus: 'UNPAID',
    statusHistory: [{ status: 'REQUESTED', by: req.user.name, note: 'Request submitted' }],
  });

  await Promise.all([
    notify(req.user._id, {
      title: 'Request submitted',
      message: `Your collection request ${doc.requestNumber} was submitted and is awaiting review.`,
      type: 'request',
      link: `/dashboard/requests/${doc._id}`,
    }),
    notifyAdmins({
      title: 'New collection request',
      message: `${req.user.name} submitted ${doc.requestNumber} (${area.name}).`,
      type: 'request',
      link: `/admin/requests/${doc._id}`,
    }),
  ]);

  res.status(201).json({ success: true, message: 'Collection request submitted successfully', data: doc });
});

router.get('/my', requireRole('customer'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = buildListFilter(req.query, { 'customer.id': req.user._id });
  if (req.query.search) filter.requestNumber = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
  const sort = getSort(req.query.sort, SORTABLE);
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).select('-statusHistory').lean(),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.get('/my/stats', requireRole('customer'), async (req, res) => {
  const me = req.user._id;
  const [result] = await CollectionRequest.aggregate([
    { $match: { 'customer.id': me } },
    {
      $facet: {
        status: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        totals: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              collectedKg: {
                $sum: {
                  $cond: [
                    { $in: ['$status', ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED']] },
                    { $reduce: { input: '$items', initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.actualWeight', 0] }] } } },
                    0,
                  ],
                },
              },
              recycledKg: {
                $sum: { $reduce: { input: '$items', initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.recyclableWeight', 0] }] } } },
              },
            },
          },
        ],
        recent: [{ $sort: { createdAt: -1 } }, { $limit: 5 }, { $project: { statusHistory: 0 } }],
      },
    },
  ]);
  const [paid] = await Payment.aggregate([
    { $match: { customer: me, status: 'PAID' } },
    { $group: { _id: null, amount: { $sum: '$amount' } } },
  ]);
  const statusMap = Object.fromEntries(result.status.map((s) => [s._id, s.count]));
  res.json({
    success: true,
    data: {
      totalRequests: result.totals[0]?.total || 0,
      pending: statusMap.REQUESTED || 0,
      scheduled: (statusMap.SCHEDULED || 0) + (statusMap.APPROVED || 0),
      completed: statusMap.COMPLETED || 0,
      totalCollectedKg: round2(result.totals[0]?.collectedKg || 0),
      totalRecycledKg: round2(result.totals[0]?.recycledKg || 0),
      totalPaid: round2(paid?.amount || 0),
      statusDistribution: result.status.map((s) => ({ status: s._id, count: s.count })),
      recent: result.recent,
    },
  });
});

router.patch('/:id/cancel', requireRole('customer', 'admin'), validate(cancelSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (!CANCELLABLE.includes(doc.status)) {
    throw new AppError(400, 'This request can no longer be cancelled because collection has already started');
  }
  doc.cancelReason = req.body.reason || (req.user.role === 'admin' ? 'Cancelled by admin' : 'Cancelled by customer');
  doc.pushStatus('CANCELLED', req.user.name, doc.cancelReason);
  await doc.save();

  if (req.user.role === 'admin') {
    await notify(doc.customer.id, { title: 'Request cancelled', message: `${doc.requestNumber} was cancelled by the admin.`, type: 'cancel', link: `/dashboard/requests/${doc._id}` });
  } else {
    await notifyAdmins({ title: 'Request cancelled', message: `${doc.customer.name} cancelled ${doc.requestNumber}.`, type: 'cancel', link: `/admin/requests/${doc._id}` });
  }
  if (doc.operator?.id) {
    await notify(doc.operator.id, { title: 'Pickup cancelled', message: `${doc.requestNumber} was cancelled.`, type: 'cancel', link: `/operator/requests/${doc._id}` });
  }
  res.json({ success: true, message: 'Request cancelled', data: doc });
});

/* ------------------------------------------------------------------ */
/* ADMIN                                                               */
/* ------------------------------------------------------------------ */

router.get('/admin/all', requireRole('admin'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = buildListFilter(req.query);
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
    filter.$or = [{ requestNumber: rx }, { 'customer.name': rx }, { 'customer.email': rx }];
  }
  if (req.query.operator) filter['operator.id'] = assertId(req.query.operator, 'operator');
  const sort = getSort(req.query.sort, SORTABLE);
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).select('-statusHistory').lean(),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.patch('/:id/approve', requireRole('admin'), validate(approveSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (!BEFORE_COLLECTION.includes(doc.status)) {
    throw new AppError(400, `Operators can only be assigned before collection starts (current status: ${doc.status})`);
  }
  const op = await User.findOne({ _id: assertId(req.body.operatorId, 'operator'), role: 'operator', isActive: { $ne: false } }).lean();
  if (!op) throw new AppError(400, 'Please select an active operator');

  const previousOperator = doc.operator?.id ? String(doc.operator.id) : null;
  const isReassign = doc.status !== 'REQUESTED';
  if (isReassign && previousOperator === String(op._id)) throw new AppError(400, 'This operator is already assigned');

  doc.operator = { id: op._id, name: op.name, email: op.email, phone: op.phone || '' };
  if (isReassign) {
    // New operator must confirm their own schedule
    doc.schedule = undefined;
    doc.pushStatus('APPROVED', req.user.name, `Reassigned to ${op.name}`);
  } else {
    doc.approvedAt = new Date();
    doc.pushStatus('APPROVED', req.user.name, `Approved and assigned to ${op.name}`);
  }
  await doc.save();

  await Promise.all([
    notify(doc.customer.id, {
      title: isReassign ? 'Operator reassigned' : 'Request approved',
      message: `${doc.requestNumber} ${isReassign ? 'was reassigned to' : 'was approved and assigned to'} ${op.name}.`,
      type: 'approved',
      link: `/dashboard/requests/${doc._id}`,
    }),
    notify(op._id, {
      title: 'New pickup assigned',
      message: `You have been assigned ${doc.requestNumber} in ${doc.pickup.areaName}. Please confirm the schedule.`,
      type: 'assigned',
      link: `/operator/requests/${doc._id}`,
    }),
    previousOperator && previousOperator !== String(op._id)
      ? notify(previousOperator, { title: 'Pickup reassigned', message: `${doc.requestNumber} was reassigned to another operator.`, type: 'info', link: '/operator/requests' })
      : null,
  ]);
  res.json({ success: true, message: isReassign ? 'Operator reassigned' : 'Request approved and operator assigned', data: doc });
});

router.patch('/:id/reject', requireRole('admin'), validate(rejectSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (!BEFORE_COLLECTION.includes(doc.status)) throw new AppError(400, 'Requests can only be rejected before collection starts');
  doc.rejectionReason = req.body.reason;
  doc.pushStatus('REJECTED', req.user.name, req.body.reason);
  await doc.save();
  await notify(doc.customer.id, {
    title: 'Request rejected',
    message: `${doc.requestNumber} was rejected: ${req.body.reason}`,
    type: 'rejected',
    link: `/dashboard/requests/${doc._id}`,
  });
  if (doc.operator?.id) {
    await notify(doc.operator.id, { title: 'Pickup cancelled', message: `${doc.requestNumber} was rejected by admin.`, type: 'cancel', link: '/operator/requests' });
  }
  res.json({ success: true, message: 'Request rejected', data: doc });
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  const hasPayment = await Payment.exists({ request: doc._id });
  if (hasPayment || doc.collection?.collectedAt || !['REQUESTED', 'REJECTED', 'CANCELLED'].includes(doc.status)) {
    throw new AppError(409, 'Requests that contain collection or payment records cannot be deleted');
  }
  await doc.deleteOne();
  res.json({ success: true, message: 'Request deleted' });
});

/* ------------------------------------------------------------------ */
/* OPERATOR                                                            */
/* ------------------------------------------------------------------ */

router.get('/operator/assigned', requireRole('operator'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = buildListFilter(req.query, { 'operator.id': req.user._id });
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
    filter.$or = [{ requestNumber: rx }, { 'customer.name': rx }, { 'pickup.address': rx }, { 'pickup.areaName': rx }];
  }
  const sort = getSort(req.query.sort, SORTABLE);
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).select('-statusHistory').lean(),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.get('/operator/stats', requireRole('operator'), async (req, res) => {
  const me = req.user._id;
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5, 1);
  sixMonthsAgo.setHours(0, 0, 0, 0);

  const [result] = await CollectionRequest.aggregate([
    { $match: { 'operator.id': me } },
    {
      $facet: {
        status: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        categories: [
          { $unwind: '$items' },
          { $match: { 'items.actualWeight': { $ne: null } } },
          { $group: { _id: '$items.name', weight: { $sum: '$items.actualWeight' } } },
          { $sort: { weight: -1 } },
        ],
        monthly: [
          { $match: { 'collection.collectedAt': { $gte: sixMonthsAgo } } },
          {
            $group: {
              _id: { y: { $year: '$collection.collectedAt' }, m: { $month: '$collection.collectedAt' } },
              pickups: { $sum: 1 },
              weight: { $sum: { $reduce: { input: '$items', initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.actualWeight', 0] }] } } } },
            },
          },
          { $sort: { '_id.y': 1, '_id.m': 1 } },
        ],
        totals: [
          { $unwind: '$items' },
          {
            $group: {
              _id: null,
              collectedKg: { $sum: { $ifNull: ['$items.actualWeight', 0] } },
              recyclableKg: { $sum: { $ifNull: ['$items.recyclableWeight', 0] } },
              nonRecyclableKg: { $sum: { $ifNull: ['$items.nonRecyclableWeight', 0] } },
            },
          },
        ],
        upcoming: [
          { $match: { status: { $in: ['APPROVED', 'SCHEDULED'] } } },
          { $sort: { 'pickup.preferredDate': 1 } },
          { $limit: 5 },
          { $project: { statusHistory: 0 } },
        ],
      },
    },
  ]);
  const s = Object.fromEntries(result.status.map((x) => [x._id, x.count]));
  const total = result.status.reduce((a, x) => a + x.count, 0);
  res.json({
    success: true,
    data: {
      totalAssigned: total,
      newAssigned: s.APPROVED || 0,
      scheduled: s.SCHEDULED || 0,
      collected: (s.COLLECTED || 0) + (s.AWAITING_PAYMENT || 0) + (s.PAID || 0),
      awaitingRecycling: s.PAID || 0,
      completed: s.COMPLETED || 0,
      totalCollectedKg: round2(result.totals[0]?.collectedKg || 0),
      recyclableKg: round2(result.totals[0]?.recyclableKg || 0),
      nonRecyclableKg: round2(result.totals[0]?.nonRecyclableKg || 0),
      statusDistribution: result.status.map((x) => ({ status: x._id, count: x.count })),
      categoryDistribution: result.categories.map((c) => ({ name: c._id, weight: round2(c.weight) })),
      monthly: result.monthly.map((m) => ({ month: `${m._id.y}-${String(m._id.m).padStart(2, '0')}`, pickups: m.pickups, weight: round2(m.weight) })),
      upcoming: result.upcoming,
    },
  });
});

// Requests awaiting sorting/recycling (PAID) + recently completed
router.get('/operator/recycling', requireRole('operator'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const status = req.query.status === 'COMPLETED' ? 'COMPLETED' : 'PAID';
  const filter = { 'operator.id': req.user._id, status };
  if (req.query.search) filter.requestNumber = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort({ paidAt: -1, updatedAt: -1 }).skip(skip).limit(limit).select('-statusHistory').lean(),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.patch('/:id/schedule', requireRole('operator'), validate(scheduleSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (!['APPROVED', 'SCHEDULED'].includes(doc.status)) throw new AppError(400, 'Only approved requests can be scheduled');
  if (req.body.date < startOfToday()) throw new AppError(400, 'Pickup date cannot be in the past');
  const isUpdate = doc.status === 'SCHEDULED';
  doc.schedule = { date: req.body.date, timeSlot: req.body.timeSlot };
  doc.pushStatus('SCHEDULED', req.user.name, `Pickup on ${req.body.date.toDateString()} (${req.body.timeSlot})`);
  await doc.save();
  await notify(doc.customer.id, {
    title: isUpdate ? 'Pickup rescheduled' : 'Pickup scheduled',
    message: `${doc.requestNumber}: pickup confirmed for ${req.body.date.toDateString()}, ${req.body.timeSlot}.`,
    type: 'scheduled',
    link: `/dashboard/requests/${doc._id}`,
  });
  res.json({ success: true, message: 'Pickup schedule saved', data: doc });
});

router.patch('/:id/collect', requireRole('operator'), validate(collectSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (doc.status !== 'SCHEDULED') throw new AppError(400, 'Waste can only be recorded for scheduled pickups');

  const byId = new Map(req.body.items.map((i) => [i.itemId, i.actualWeight]));
  if (byId.size !== req.body.items.length) throw new AppError(400, 'Duplicate category entries');
  for (const item of doc.items) {
    if (!byId.has(String(item._id))) throw new AppError(400, `Actual weight is required for ${item.name}`);
  }
  if (byId.size !== doc.items.length) throw new AppError(400, 'Unknown category in collection record');

  doc.items.forEach((item) => {
    item.actualWeight = round2(byId.get(String(item._id)));
  });
  if (totalWeight(doc.items, 'actualWeight') <= 0) throw new AppError(400, 'Total collected weight must be greater than 0 kg');

  const collectedAt = req.body.collectedAt || new Date();
  if (collectedAt > new Date(Date.now() + 5 * 60 * 1000)) throw new AppError(400, 'Collection date cannot be in the future');

  // Final fee is ALWAYS computed on the backend from actual weight x SAVED unit price
  doc.finalFee = round2(doc.items.reduce((s, i) => s + i.actualWeight * i.pricePerKg, 0));
  doc.collection = { collectedAt, proofImage: req.body.proofImage, notes: req.body.notes };
  doc.pushStatus('COLLECTED', req.user.name, `Collected ${totalWeight(doc.items, 'actualWeight')} kg`);
  await doc.save();

  await notify(doc.customer.id, {
    title: 'Waste collected',
    message: `${doc.requestNumber}: ${totalWeight(doc.items, 'actualWeight')} kg collected. Final fee is being confirmed.`,
    type: 'collected',
    link: `/dashboard/requests/${doc._id}`,
  });
  res.json({ success: true, message: 'Collection recorded. Review and confirm the final fee.', data: doc });
});

router.patch('/:id/confirm-fee', requireRole('operator'), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (doc.status !== 'COLLECTED') throw new AppError(400, 'Final fee can only be confirmed after collection');
  // Recalculate - operators can never supply an amount
  doc.finalFee = round2(doc.items.reduce((s, i) => s + (i.actualWeight || 0) * i.pricePerKg, 0));
  doc.pushStatus('AWAITING_PAYMENT', req.user.name, `Final fee ${doc.finalFee}`);
  await doc.save();
  await notify(doc.customer.id, {
    title: 'Payment due',
    message: `${doc.requestNumber}: final collection fee is ${doc.finalFee}. Please complete the payment.`,
    type: 'payment',
    link: `/dashboard/requests/${doc._id}`,
  });
  res.json({ success: true, message: 'Final fee confirmed. Customer has been notified.', data: doc });
});

router.patch('/:id/recycling', requireRole('operator'), validate(recyclingSchema), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (doc.status !== 'PAID' || doc.paymentStatus !== 'PAID') {
    throw new AppError(400, 'Recycling can only be recorded after payment is verified');
  }
  const item = doc.items.id(req.body.itemId);
  if (!item) throw new AppError(404, 'Category not found in this request');

  const { recyclableWeight, nonRecyclableWeight } = req.body;
  if (Math.abs(round2(recyclableWeight + nonRecyclableWeight) - round2(item.actualWeight)) > 0.01) {
    throw new AppError(400, `Recyclable + non-recyclable weight must equal the collected weight (${item.actualWeight} kg)`);
  }

  let center = { id: null, name: '' };
  if (req.body.recyclingCenterId) {
    const c = await RecyclingCenter.findOne({ _id: req.body.recyclingCenterId, isActive: true }).lean();
    if (!c) throw new AppError(400, 'Selected recycling center is not active');
    center = { id: c._id, name: c.name };
  }

  item.recyclableWeight = round2(recyclableWeight);
  item.nonRecyclableWeight = round2(nonRecyclableWeight);
  item.recyclingCenter = center;
  item.processingNotes = req.body.processingNotes;
  item.processingStatus = 'PROCESSED';
  item.processedAt = new Date();
  await doc.save();
  res.json({ success: true, message: `${item.name} marked as processed`, data: doc });
});

router.patch('/:id/complete', requireRole('operator'), async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  if (doc.status !== 'PAID' || doc.paymentStatus !== 'PAID') throw new AppError(400, 'Only paid requests can be completed');
  const pending = doc.items.filter((i) => i.processingStatus !== 'PROCESSED');
  if (pending.length) throw new AppError(400, `Process all categories first (pending: ${pending.map((p) => p.name).join(', ')})`);
  doc.completedAt = new Date();
  doc.pushStatus('COMPLETED', req.user.name, 'Waste processing finished');
  await doc.save();
  const recycled = totalWeight(doc.items, 'recyclableWeight');
  await Promise.all([
    notify(doc.customer.id, {
      title: 'Recycling completed',
      message: `${doc.requestNumber} is complete. ${recycled} kg of your waste was recycled. Thank you!`,
      type: 'completed',
      link: `/dashboard/requests/${doc._id}`,
    }),
    notifyAdmins({ title: 'Request completed', message: `${doc.requestNumber} was completed by ${req.user.name}.`, type: 'completed', link: `/admin/requests/${doc._id}` }),
  ]);
  res.json({ success: true, message: 'Request marked as completed', data: doc });
});

/* ------------------------------------------------------------------ */
/* SHARED: details (ownership enforced)                                */
/* ------------------------------------------------------------------ */

router.get('/:id', async (req, res) => {
  const doc = await loadOwned(req, req.params.id);
  const payments = await Payment.find({ request: doc._id }).sort({ createdAt: -1 }).select('-__v').lean();
  res.json({ success: true, data: { ...doc.toObject(), payments } });
});

export default router;
