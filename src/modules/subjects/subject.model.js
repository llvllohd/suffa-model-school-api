const mongoose = require('mongoose');
const softDelete = require('../../utils/softDelete.plugin');

const subjectSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Subject name is required'],
      trim: true,
      minlength: [2, 'Subject name must be at least 2 characters'],
      maxlength: [50, 'Subject name cannot exceed 50 characters'],
    },
    displayName: {
      type: String,
      trim: true,
      minlength: [2, 'Display name must be at least 2 characters'],
      maxlength: [50, 'Display name cannot exceed 50 characters'],
    },
    code: {
      type: String,
      trim: true,
      maxlength: [30, 'Subject code cannot exceed 30 characters'],
    },
    defaultCategories: {
      type: [
        {
          categoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Category',
            required: [true, 'Category id is required'],
          },
          maxMarks: {
            type: Number,
            required: [true, 'Max Marks is required'],
            min: [1, 'Max Marks must be at least 1'],
            max: [1000, 'Max Marks cannot exceed 1000'],
          },
          order: {
            type: Number,
            required: [true, 'Order is required'],
            min: [1, 'Order must be at least 1'],
          },
          _id: false,
        },
      ],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

subjectSchema.plugin(softDelete);

// Same as Category / Class - Partial + Case-insensitive - Only non-deleted names unique, deleted can be reused
// Example: English == english, a deleted English can be recreated
subjectSchema.index({ name: 1 }, { unique: true, partialFilterExpression: { isDeleted: false }, collation: { locale: 'en', strength: 2 } });

module.exports = mongoose.model('Subject', subjectSchema);
