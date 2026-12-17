import { Router } from 'express';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { Payment } from '../models/Payment.js';
import { User } from '../models/User.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { round2 } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken, requireRole('admin'));

const COLLECTED_STATES = ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED'];
const sumItems = (field) => ({
  $reduce: { input: '$items', initialValue: 0, in: { $add: ['$$value', { $ifNull: [`$$this.${field}`, 0] }] } },
});

function lastMonths(n = 12) {
  const out = [];
  const d = new Date();
  d.setDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

router.get('/admin', async (_req, res) => {
  const months = lastMonths(12);
  const since = new Date(`${months[0]}-01T00:00:00.000Z`);

  const [users, [reqAgg], [payAgg]] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    CollectionRequest.aggregate([
      {
        $facet: {
          status: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          totals: [
            { $match: { status: { $in: COLLECTED_STATES } } },
            {
              $group: {
                _id: null,
                collected: { $sum: sumItems('actualWeight') },
                recyclable: { $sum: sumItems('recyclableWeight') },
                nonRecyclable: { $sum: sumItems('nonRecyclableWeight') },
              },
            },
          ],
          monthlyRequests: [
            { $match: { createdAt: { $gte: since } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
                requests: { $sum: 1 },
                completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
              },
            },
          ],
          monthlyWaste: [
            { $match: { 'collection.collectedAt': { $gte: since } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$collection.collectedAt' } },
                collected: { $sum: sumItems('actualWeight') },
                recycled: { $sum: sumItems('recyclableWeight') },
              },
            },
          ],
          byCategory: [
            { $match: { status: { $in: COLLECTED_STATES } } },
            { $unwind: '$items' },
            {
              $group: {
                _id: '$items.category',
                name: { $last: '$items.name' },
                weight: { $sum: { $ifNull: ['$items.actualWeight', 0] } },
                recyclable: { $sum: { $ifNull: ['$items.recyclableWeight', 0] } },
                revenue: { $sum: { $multiply: [{ $ifNull: ['$items.actualWeight', 0] }, '$items.pricePerKg'] } },
              },
            },
            { $sort: { weight: -1 } },
          ],
          byArea: [
            {
              $group: {
                _id: '$pickup.area',
                name: { $last: '$pickup.areaName' },
                city: { $last: '$pickup.city' },
                requests: { $sum: 1 },
                completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
                collected: { $sum: { $cond: [{ $in: ['$status', COLLECTED_STATES] }, sumItems('actualWeight'), 0] } },
              },
            },
            { $sort: { requests: -1 } },
          ],
          centers: [
            { $unwind: '$items' },
            { $match: { 'items.processingStatus': 'PROCESSED', 'items.recyclingCenter.id': { $ne: null } } },
            {
              $group: {
                _id: '$items.recyclingCenter.id',
                name: { $last: '$items.recyclingCenter.name' },
                recycled: { $sum: '$items.recyclableWeight' },
                received: { $sum: '$items.actualWeight' },
                batches: { $sum: 1 },
              },
            },
            { $addFields: { rate: { $cond: [{ $gt: ['$received', 0] }, { $multiply: [{ $divide: ['$recycled', '$received'] }, 100] }, 0] } } },
            { $sort: { recycled: -1 } },
          ],
          recent: [{ $sort: { createdAt: -1 } }, { $limit: 6 }, { $project: { statusHistory: 0 } }],
        },
      },
    ]),
    Payment.aggregate([
      { $match: { status: 'PAID' } },
      {
        $facet: {
          total: [{ $group: { _id: null, revenue: { $sum: '$amount' }, count: { $sum: 1 } } }],
          monthly: [
            { $match: { paidAt: { $gte: since } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$paidAt' } }, revenue: { $sum: '$amount' }, payments: { $sum: 1 } } },
          ],
        },
      },
    ]),
  ]);

  const roles = Object.fromEntries(users.map((u) => [u._id || 'customer', u.count]));
  const status = Object.fromEntries(reqAgg.status.map((s) => [s._id, s.count]));
  const totals = reqAgg.totals[0] || { collected: 0, recyclable: 0, nonRecyclable: 0 };
  const mReq = Object.fromEntries(reqAgg.monthlyRequests.map((m) => [m._id, m]));
  const mWaste = Object.fromEntries(reqAgg.monthlyWaste.map((m) => [m._id, m]));
  const mRev = Object.fromEntries(payAgg.monthly.map((m) => [m._id, m]));

  res.json({
    success: true,
    data: {
      summary: {
        totalCustomers: roles.customer || 0,
        totalOperators: roles.operator || 0,
        totalRequests: reqAgg.status.reduce((a, s) => a + s.count, 0),
        pendingRequests: status.REQUESTED || 0,
        scheduledPickups: status.SCHEDULED || 0,
        completedRequests: status.COMPLETED || 0,
        totalWasteCollected: round2(totals.collected),
        totalRecycled: round2(totals.recyclable),
        totalNonRecycled: round2(totals.nonRecyclable),
        totalRevenue: round2(payAgg.total[0]?.revenue || 0),
        successfulPayments: payAgg.total[0]?.count || 0,
      },
      monthly: months.map((m) => ({
        month: m,
        requests: mReq[m]?.requests || 0,
        completed: mReq[m]?.completed || 0,
        revenue: round2(mRev[m]?.revenue || 0),
        collected: round2(mWaste[m]?.collected || 0),
        recycled: round2(mWaste[m]?.recycled || 0),
      })),
      statusDistribution: reqAgg.status.map((s) => ({ status: s._id, count: s.count })),
      categoryDistribution: reqAgg.byCategory.map((c) => ({ name: c.name, weight: round2(c.weight), recyclable: round2(c.recyclable), revenue: round2(c.revenue) })),
      recycling: [
        { name: 'Recyclable', value: round2(totals.recyclable) },
        { name: 'Non-recyclable', value: round2(totals.nonRecyclable) },
      ],
      areas: reqAgg.byArea.map((a) => ({ name: a.name, city: a.city, requests: a.requests, completed: a.completed, collected: round2(a.collected) })),
      centers: reqAgg.centers.map((c) => ({ name: c.name, recycled: round2(c.recycled), received: round2(c.received), batches: c.batches, rate: round2(c.rate) })),
      recent: reqAgg.recent,
    },
  });
});

export default router;
