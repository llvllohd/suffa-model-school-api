// One-off migration: introduce isDeleted / deletedAt / deletedBy (shared soft-delete plugin).
//
// Run ONCE, BEFORE deploying the new code:   node seeds/migrate.softDelete.js
// Safe to re-run (idempotent).
//
// Until now `isActive: false` was the only way a record became inactive, and it only happened through DELETE.
// So every existing `isActive: false` record is treated as deleted; every other record as not deleted.
//
// Uses the raw collections on purpose - the default query scope of the plugin would hide deleted rows.
// After the data is fixed, syncIndexes() replaces the old `{ isActive: true }` partial unique indexes
// with the new `{ isDeleted: false }` ones (same index name + different options cannot coexist).
require('dotenv').config();
const mongoose = require('mongoose');

// No automatic index builds while migrating. Otherwise Mongoose starts building the NEW indexes the moment it
// connects, racing with (and blocking) the explicit drop of the OLD ones below. Must be set before models load.
mongoose.set('autoIndex', false);

const models = [
  require('../src/modules/users/user.model'),
  require('../src/modules/categories/category.model'),
  require('../src/modules/classes/class.model'),
  require('../src/modules/sections/section.model'),
  require('../src/modules/subjects/subject.model'),
  require('../src/modules/subjectAllocations/subjectAllocation.model'),
  require('../src/modules/subjectAssignments/subjectAssignment.model'),
  require('../src/modules/lessons/lesson.model'),
];

const migrate = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('DB connected - soft delete migration');

    for (const Model of models) {
      const col = Model.collection;

      // Inactive (deleted through the old DELETE endpoints) -> soft deleted, keep when it happened.
      const deleted = await col.updateMany({ isActive: false, isDeleted: { $ne: true } }, [
        { $set: { isDeleted: true, deletedAt: { $ifNull: ['$updatedAt', '$$NOW'] }, deletedBy: null } },
      ]);

      // Everything else -> not deleted (partial unique indexes need the field to exist).
      const live = await col.updateMany({ isDeleted: { $exists: false } }, { $set: { isDeleted: false, deletedAt: null, deletedBy: null } });

      console.log(`${Model.modelName}: ${deleted.modifiedCount} marked deleted, ${live.modifiedCount} marked live`);
    }

    for (const Model of models) {
      await Model.syncIndexes();
      console.log(`${Model.modelName}: indexes synced`);
    }

    console.log('Migration complete');
    process.exit(0);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
};

migrate();
