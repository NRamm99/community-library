import mongoose from 'mongoose';
import { isPasswordHash } from '../security/passwordHash.js';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      unique: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
      validate: { validator: isPasswordHash, message: 'A valid password hash is required' },
    },
    passwordResetTokenHash: { type: String, select: false, index: { sparse: true } },
    passwordResetExpiresAt: { type: Date, select: false },
    sessionVersion: { type: Number, default: 0 },
    role: {
      type: String,
      required: true,
      enum: ['user', 'volunteer', 'admin'],
      default: 'user',
      get(role) {
        return this.isGlobalAdmin ? 'admin' : role;
      },
      validate: {
        validator(role) {
          return !this.isGlobalAdmin || role === 'admin';
        },
        message: 'The global admin must have the admin role',
      },
    },
    isGlobalAdmin: { type: Boolean, required: true, default: false, immutable: true },
  },
  { collection: 'users' },
);

userSchema.index(
  { isGlobalAdmin: 1 },
  { unique: true, partialFilterExpression: { isGlobalAdmin: true } },
);

export const User = mongoose.model('User', userSchema);
