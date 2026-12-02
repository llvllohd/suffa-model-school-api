// Shared soft-delete plugin - industry-standard pattern.
//
// Two separate concepts:
//   isActive  - reversible status (admin can deactivate / reactivate). Record stays visible to admin.
//   isDeleted - soft delete. Record is hidden from every normal query and kept for history / restore.
//
// Adds fields:   isDeleted, deletedAt, deletedBy
// Adds methods:  doc.softDelete(deletedBy, { session }), doc.restore({ session })
// Default scope: find / findOne / findOneAndUpdate / countDocuments / distinct / updateOne / updateMany / aggregate
//                skip deleted rows. Opt in to deleted rows with `.setOptions({ withDeleted: true })`
//                (for populate use `options: { withDeleted: true }`).
//
// softDelete() also sets `isActive = false` when the schema has that field, so every existing `isActive` check
// (auth, allocations, attendance, dashboard) keeps working without changes.
// restore() leaves `isActive = false` - admin reactivates deliberately.
//
// NOTE: scope uses `$ne: true`, so documents created before the migration (no `isDeleted` field) are still visible.
// Partial unique indexes use `{ isDeleted: false }`, which needs the field to exist - run seeds/migrate.softDelete.js.
const mongoose = require('mongoose');

const SCOPED_QUERY_OPS = ['find', 'findOne', 'findOneAndUpdate', 'countDocuments', 'distinct', 'updateOne', 'updateMany'];

module.exports = function softDeletePlugin(schema) {
  schema.add({
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  });

  // Default scope - hide deleted rows unless the query opts in or already filters on isDeleted itself.
  schema.pre(SCOPED_QUERY_OPS, function (next) {
    if (this.getOptions().withDeleted) return next();
    if (this.getFilter().isDeleted === undefined) {
      this.where({ isDeleted: { $ne: true } });
    }
    next();
  });

  schema.pre('aggregate', function (next) {
    if (this.options?.withDeleted) return next();
    this.pipeline().unshift({ $match: { isDeleted: { $ne: true } } });
    next();
  });

  // Soft delete a loaded document. `deletedBy` = User._id of the admin performing the delete.
  schema.methods.softDelete = function (deletedBy, saveOptions = {}) {
    this.isDeleted = true;
    this.deletedAt = new Date();
    this.deletedBy = deletedBy || null;
    if (schema.path('isActive')) this.isActive = false;
    return this.save(saveOptions);
  };

  // Restore a soft-deleted document (load it with `withDeleted: true`). Stays inactive until reactivated.
  schema.methods.restore = function (saveOptions = {}) {
    this.isDeleted = false;
    this.deletedAt = null;
    this.deletedBy = null;
    return this.save(saveOptions);
  };
};
