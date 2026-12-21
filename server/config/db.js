const mongoose = require('mongoose');

/**
 * Connect to MongoDB (local or MongoDB Atlas).
 * Enables strict query mode and fails loudly on startup error.
 */
async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is required.');
  }

  mongoose.set('strictQuery', true);

  mongoose.connection.on('error', (err) => {
    console.error('[DB] MongoDB connection error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[DB] MongoDB disconnected.');
  });

  await mongoose.connect(uri, {
    autoIndex: true, // Ensures TTL and lookup indexes are created
    serverSelectionTimeoutMS: 10000,
  });

  console.log('[DB] Connected to MongoDB.');

  // Drop legacy TTL indexes if they exist so rooms/messages never auto-expire
  for (const collectionName of ['rooms', 'messages']) {
    try {
      const col = mongoose.connection.db.collection(collectionName);
      const indexes = await col.indexes();
      for (const idx of indexes) {
        if (idx.expireAfterSeconds !== undefined) {
          await col.dropIndex(idx.name);
          console.log(`[DB] Dropped legacy TTL index "${idx.name}" on ${collectionName}.`);
        }
      }
    } catch (err) {
      // Collection may not exist yet on a fresh database
      if (err.codeName !== 'NamespaceNotFound') {
        console.warn(`[DB] Index check skipped for ${collectionName}:`, err.message);
      }
    }
  }
}

module.exports = connectDB;
