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

// Same shape as Subject.defaultCategories, plus timeGuide.
// Name and type live on Category and are read through populate.
const lessonCategorySchema = new mongoose.Schema(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'Category id is required'],
    },
    maxMarks: {
      type: Number,
      required: [true, 'Max Marks is required'],
      min: [0.1, 'Max Marks must be greater than 0'],
      max: [1000, 'Max Marks cannot exceed 1000'],
    },
    order: {
      type: Number,
      required: [true, 'Order is required'],
      min: [1, 'Order must be at least 1'],
    },
    // Only meaningful when the Category type is time.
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
    // Planned month for this Lesson. It is a label, not a lock.
    // A Lesson may run past its month, Maths in particular.
    calendarMonth: {
      type: Number,
      required: [true, 'Calendar month is required'],
      min: [1, 'Calendar month must be between 1 and 12'],
      max: [12, 'Calendar month must be between 1 and 12'],
    },
    academicYear: {
      type: Number,
      required: [true, 'Academic year is required'],
      min: [2000, 'Academic year is invalid'],
      max: [2100, 'Academic year is invalid'],
    },
    // Lesson scope - which classes this Lesson belongs to.
    // Empty array means all classes.
    // Example: [] = all classes, [Class5] = only Class 5,
    // [Class5, Class6] = Class 5 and Class 6.
    classIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Class',
      },
    ],
    // Lesson scope - which sections this Lesson belongs to.
    // Empty array means all sections of the selected classes.
    // Example: classIds [Class5] + sectionIds [] = 5-A, 5-B, all sections.
    // Example: classIds [Class5] + sectionIds [5-A] = only 5-A.
    // If sectionIds is filled, classIds must also be filled.
    // This rule is checked in lesson.helper validateLessonScope.
    sectionIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Section',
      },
    ],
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

// No unique index on order anymore.
// Same order is allowed for different classes or sections,
// for example Class 5-A Lesson 1 and Class 5-B Lesson 1.
// Order uniqueness inside overlapping scope is checked in controller,
// because MongoDB index cannot understand empty array means all.
lessonSchema.index({ subjectId: 1, semester: 1, order: 1, academicYear: 1 });
lessonSchema.index({ subjectId: 1, semester: 1, isActive: 1 });
lessonSchema.index({ academicYear: 1, calendarMonth: 1, isActive: 1 });
// Fast scope filtering by class and section.
// Two separate indexes because MongoDB does not allow two array
// fields in one index (parallel arrays error).
lessonSchema.index({ classIds: 1 });
lessonSchema.index({ sectionIds: 1 });

module.exports = mongoose.model('Lesson', lessonSchema);