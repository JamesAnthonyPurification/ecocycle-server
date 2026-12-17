import multer from 'multer';
import { AppError } from '../utils/AppError.js';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export const uploadImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED.includes(file.mimetype)) return cb(new AppError(400, 'Only JPG, PNG, WEBP or GIF images are allowed'));
    cb(null, true);
  },
}).single('image');
