import mongoose from 'mongoose';

const shelfSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true },
    genre: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const bookSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    shelf: { type: shelfSchema, default: null },
  },
  { _id: false },
);

const notificationSchema = new mongoose.Schema(
  {
    audience: { type: String, required: true, enum: ['volunteer', 'admin'] },
    type: { type: String, required: true, trim: true },
    referenceType: { type: String, required: true, enum: ['book', 'report', 'donation'] },
    referenceId: { type: mongoose.Schema.Types.ObjectId, required: true },
    book: { type: bookSchema, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    handledAt: { type: Date, default: null },
  },
  { collection: 'notifications', versionKey: false },
);

export const Notification = mongoose.model('Notification', notificationSchema);
