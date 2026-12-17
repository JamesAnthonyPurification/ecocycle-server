import mongoose from 'mongoose';

/**
 * Maps the Better Auth "user" collection. Better Auth owns writes for
 * authentication data; the API only updates profile/role/status fields.
 */
const userSchema = new mongoose.Schema(
  {
    name: String,
    email: { type: String, lowercase: true, trim: true },
    emailVerified: Boolean,
    image: String,
    role: { type: String, enum: ['customer', 'operator', 'admin'], default: 'customer' },
    phone: String,
    address: String,
    isActive: { type: Boolean, default: true },
    createdAt: Date,
    updatedAt: Date,
  },
  { collection: 'user', strict: false, versionKey: false }
);

export const User = mongoose.models.User || mongoose.model('User', userSchema);
