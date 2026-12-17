const mongoose = require('mongoose');
const softDelete = require('../../utils/softDelete.plugin');

const timeGuideSchema = new mongoose.Schema(
  {
    marks: {
      type: Number,
      required: [true, 'Guide marks are required'],
      min: [0, 'Guide marks cannot be negative'],
      max: [1000, 'Guide marks cannot exceed 1000'],
    },
    maxTime: {
      type: String,
      required: [true, 'Guide maxTime is required'],
      trim: true,
      match: [/^\d+:[0-5]\d$/, 'Time must use M:SS format'],
    },
  },
  { _id: false },
);

const lessonCategorySchema = new mongoose.Schema(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'Category id is required'],
    },
    name: {
      type: String,
      required: [true, 'Category name is required'],
      trim: true,
    },
    maxMarks: {
      type: Number,
      required: [true, 'Max Marks is required'],
      min: [0.1, 'Max Marks must be greater than 0'],
      max: [1000, 'Max Marks cannot exceed 1000'],
    },
    type: {
      type: String,
      enum: { values: ['time', 'marks'], message: 'Category type must be time or marks' },
      required: [true, 'Category type is required'],
    },
    timeGuide: {
      type: [timeGuideSchema],
      default: [],
    },
  },
  { _id: false },
);

const lessonSchema = new mongoose.Schema(
  {
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: [true, 'Subject is required'],
    },
    name: {
      type: String,
      required: [true, 'Lesson name is required'],
      trim: true,
      minlength: [2, 'Lesson name must be at least 2 characters'],
      maxlength: [100, 'Lesson name cannot exceed 100 characters'],
    },
    shortName: {
      type: String,
      required: [true, 'Short name is required'],
      trim: true,
      minlength: [1, 'Short name is required'],
      maxlength: [30, 'Short name cannot exceed 30 characters'],
    },
    order: {
      type: Number,
      required: [true, 'Lesson order is required'],
      min: [1, 'Lesson order must be at least 1'],
      max: [6, 'Lesson order cannot exceed 6'],
    },
    semester: {
      type: Number,
      required: [true, 'Semester is required'],
      enum: { values: [1, 2], message: 'Semester must be 1 or 2' },
    },
    categories: {
      type: [lessonCategorySchema],
      default: [],
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
        message: 'At least one Lesson category is required',
      },
    },
    totalMax: {
      type: Number,
      required: [true, 'Total max is required'],
      min: [0.1, 'Total max must be greater than 0'],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

lessonSchema.plugin(softDelete);

lessonSchema.index(
  { subjectId: 1, semester: 1, order: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
lessonSchema.index({ subjectId: 1, semester: 1, isActive: 1 });

module.exports = mongoose.model('Lesson', lessonSchema);
