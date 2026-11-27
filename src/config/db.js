import mongoose from 'mongoose';

export async function connectMongo(uri = process.env.MONGODB_URI, options) {
  if (!uri) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(uri, options);
  return mongoose.connection;
}
