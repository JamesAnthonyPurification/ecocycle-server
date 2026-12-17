import mongoose from 'mongoose';

const areaSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

areaSchema.index({ name: 1, city: 1 }, { unique: true });

export const Area = mongoose.models.Area || mongoose.model('Area', areaSchema);
