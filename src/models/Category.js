import mongoose from 'mongoose';

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    description: { type: String, required: true, trim: true },
    image: { type: String, required: true },
    pricePerKg: { type: Number, required: true, min: 0 },
    examples: [{ type: String, trim: true }],
    recyclable: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

categorySchema.index({ name: 'text', description: 'text' });

export const Category = mongoose.models.Category || mongoose.model('Category', categorySchema);
