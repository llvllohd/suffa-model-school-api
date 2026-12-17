const mongoose = require('mongoose');

const lessonEntrySchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: [true, 'Student is required'],
    },
    classId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Class',
      required: [true, 'Class is required'],
    },
    sectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Section',
      required: [true, 'Section is required'],
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: [true, 'Subject is required'],
    },
    lessonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lesson',
      required: [true, 'Lesson is required'],
    },
    semester: {
      type: Number,
      required: [true, 'Semester is required'],
      enum: { values: [1, 2], message: 'Semester must be 1 or 2' },
    },
    entries: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    total: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: { values: ['done', 'pending', 'not_started'], message: 'Invalid Lesson entry status' },
      required: [true, 'Status is required'],
      default: 'not_started',
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Updated by is required'],
    },
  },
  { timestamps: true },
);

lessonEntrySchema.index({ lessonId: 1, studentId: 1 }, { unique: true });
lessonEntrySchema.index({ lessonId: 1, classId: 1, sectionId: 1 });
lessonEntrySchema.index({ studentId: 1, lessonId: 1 });

module.exports = mongoose.model('LessonEntry', lessonEntrySchema);
