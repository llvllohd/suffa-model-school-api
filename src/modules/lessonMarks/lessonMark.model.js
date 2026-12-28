const mongoose = require('mongoose');

// One category result inside categoryMarks.
// The map key is the categoryId, the value follows this shape.
const categoryMarkSchema = new mongoose.Schema(
  {
    marks: {
      type: Number,
      default: null,
      min: [0, 'Marks cannot be negative'],
    },
    // Only for time categories
    time: {
      type: String,
      trim: true,
      match: [/^\d+:[0-5]\d$/, 'Time must use M:SS format'],
    },
    // Only for time categories
    date: {
      type: String,
      trim: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format'],
    },
  },
  { _id: false },
);

const lessonMarkSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: [true, 'Student is required'],
    },
    // Snapshot fields - class and section at the time marks were first
    // created. They must not change when the student later transfers,
    // otherwise previous reports lose their original class and section.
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
    // Copied from Lesson so previous-year reports can be fetched
    // directly by student and year without joining Lesson first.
    academicYear: {
      type: Number,
      required: [true, 'Academic year is required'],
      min: [2000, 'Academic year is invalid'],
      max: [2100, 'Academic year is invalid'],
    },
    // Keyed by categoryId - { [categoryId]: { marks, time, date } }
    categoryMarks: {
      type: Map,
      of: categoryMarkSchema,
      default: {},
    },
    total: {
      type: Number,
      default: null,
      min: [0, 'Total cannot be negative'],
    },
    status: {
      type: String,
      enum: {
        values: ['done', 'pending', 'not_started'],
        message: 'Invalid Lesson mark status',
      },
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

// One marks record per student per lesson
lessonMarkSchema.index({ lessonId: 1, studentId: 1 }, { unique: true });
// Class and section wise marks listing
lessonMarkSchema.index({ lessonId: 1, classId: 1, sectionId: 1 });
// Student wise marks lookup
lessonMarkSchema.index({ studentId: 1, lessonId: 1 });
// Previous reports - one student, one academic year, one semester
lessonMarkSchema.index({ studentId: 1, academicYear: 1, semester: 1 });

module.exports = mongoose.model('LessonMark', lessonMarkSchema);
