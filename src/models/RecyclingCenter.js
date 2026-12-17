import mongoose from 'mongoose';

const recyclingCenterSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    phone: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const RecyclingCenter =
  mongoose.models.RecyclingCenter || mongoose.model('RecyclingCenter', recyclingCenterSchema);
