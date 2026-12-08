import express from 'express';
import mongoose from 'mongoose';
import { createApp } from './src/app.js';
import { initIndexes } from './src/models.js';

const mongoUrl = process.env.MONGODB_URI;
const secret = process.env.SESSION_SECRET;
if (!mongoUrl || !secret || secret.length < 32)
  throw new Error('Set MONGODB_URI and a SESSION_SECRET of at least 32 characters.');

await mongoose.connect(mongoUrl, { maxPoolSize: 5, serverSelectionTimeoutMS: 5000 });
await initIndexes();

export default createApp({
  app: express(),
  mongoUrl,
  secret,
  production: true,
  trustProxy: true,
  uploadStorage: 'mongodb',
  maxUploadBytes: 4 * 1024 * 1024,
});
