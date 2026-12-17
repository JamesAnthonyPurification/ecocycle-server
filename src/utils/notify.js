import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';

/** Stores an in-app notification. Never throws: notifications must not break workflows. */
export async function notify(userId, { title, message, type = 'info', link = '' }) {
  try {
    if (!userId) return;
    await Notification.create({ user: userId, title, message, type, link });
  } catch (err) {
    console.error('[notify] failed', err.message);
  }
}

export async function notifyAdmins(payload) {
  try {
    const admins = await User.find({ role: 'admin' }).select('_id').lean();
    await Promise.all(admins.map((a) => notify(a._id, payload)));
  } catch (err) {
    console.error('[notify] admins failed', err.message);
  }
}
