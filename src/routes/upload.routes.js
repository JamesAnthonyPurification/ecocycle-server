import { Router } from 'express';
import cloudinary from '../config/cloudinary.js';
import { env } from '../config/env.js';
import { verifyToken } from '../middleware/auth.js';
import { uploadImage } from '../middleware/upload.js';
import { AppError } from '../utils/AppError.js';

const router = Router();

const FOLDERS = ['categories', 'profiles', 'waste', 'proofs'];

router.post('/', verifyToken, uploadImage, async (req, res) => {
  if (!req.file) throw new AppError(400, 'Please choose an image to upload');
  if (!env.CLOUDINARY_CLOUD_NAME) throw new AppError(503, 'Image hosting is not configured');
  // Only admins may upload category images
  const folder = FOLDERS.includes(req.query.folder) ? req.query.folder : 'misc';
  if (folder === 'categories' && req.user.role !== 'admin') throw new AppError(403, 'Not allowed');

  const result = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: `ecocycle/${folder}`, resource_type: 'image', transformation: [{ width: 1200, crop: 'limit', quality: 'auto' }] },
      (err, out) => (err ? reject(err) : resolve(out))
    );
    stream.end(req.file.buffer);
  });
  res.status(201).json({ success: true, data: { url: result.secure_url, publicId: result.public_id } });
});

export default router;
