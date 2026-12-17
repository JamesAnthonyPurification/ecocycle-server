import { Router } from 'express';
import { Notification } from '../models/Notification.js';
import { verifyToken } from '../middleware/auth.js';
import { assertId, getPagination, paginated } from '../utils/helpers.js';

const router = Router();
router.use(verifyToken);

router.get('/', async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, 15);
  const filter = { user: req.user._id };
  if (req.query.unread === 'true') filter.isRead = false;
  const [data, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: req.user._id, isRead: false }),
  ]);
  res.json({ success: true, unread, ...paginated(data, total, page, limit) });
});

router.patch('/read-all', async (req, res) => {
  await Notification.updateMany({ user: req.user._id, isRead: false }, { isRead: true });
  res.json({ success: true, message: 'All notifications marked as read' });
});

router.patch('/:id/read', async (req, res) => {
  await Notification.updateOne({ _id: assertId(req.params.id), user: req.user._id }, { isRead: true });
  res.json({ success: true });
});

router.delete('/:id', async (req, res) => {
  await Notification.deleteOne({ _id: assertId(req.params.id), user: req.user._id });
  res.json({ success: true, message: 'Notification removed' });
});

export default router;
