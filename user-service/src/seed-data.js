const User = require('./user.model');

const mockUsers = [
  { userId: 'u1', name: 'Alice', email: 'alice@example.com' },
  { userId: 'u2', name: 'Bob', email: 'bob@example.com' },
];

/**
 * An earlier version created a unique index on `user_id`, a field no document has. With it in place
 * only one user can be inserted, so it is dropped. Documents are not touched.
 */
async function dropStaleIndex() {
  const indexes = await User.collection.indexes().catch((error) => {
    if (error.codeName === 'NamespaceNotFound') return [];
    throw error;
  });
  if (indexes.some((index) => index.name === 'user_id_1' && index.unique && !index.sparse)) {
    await User.collection.dropIndex('user_id_1');
  }
}

/** Inserts the mock users that are missing. With `reset`, deletes every user first. */
async function seedUsers({ reset = false } = {}) {
  await dropStaleIndex();
  if (reset) await User.deleteMany({});
  const result = await User.bulkWrite(
    mockUsers.map((user) => ({
      updateOne: { filter: { userId: user.userId }, update: { $setOnInsert: user }, upsert: true },
    })),
  );
  return result.upsertedCount;
}

module.exports = { seedUsers };
