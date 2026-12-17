import { Router } from 'express';
import { User } from '../models/User.js';
import { verifyToken } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { profileUpdateSchema } from '../utils/schemas.js';

const router = Router();
router.use(verifyToken);

router.get('/me', async (req, res) => {
  const user = await User.findById(req.user._id).select('-__v').lean();
  res.json({ success: true, data: user });
});

// Only safe profile fields are accepted - role, email and isActive can never be changed here.
router.patch('/me', validate(profileUpdateSchema), async (req, res) => {
  const update = { ...req.body, updatedAt: new Date() };
  if (update.image === '') delete update.image;
  const user = await User.findByIdAndUpdate(req.user._id, { $set: update }, { new: true }).lean();
  res.json({ success: true, message: 'Profile updated', data: user });
});

export default router;
