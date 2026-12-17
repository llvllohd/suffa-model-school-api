const mongoose = require('mongoose');

const semesterReportSchema = new mongoose.Schema(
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
    semester: {
      type: Number,
      required: [true, 'Semester is required'],
      enum: { values: [1, 2], message: 'Semester must be 1 or 2' },
    },
    remarks: {
      type: String,
      trim: true,
      maxlength: [2000, 'Remarks cannot exceed 2000 characters'],
      default: '',
    },
    achievements: {
      type: String,
      trim: true,
      maxlength: [2000, 'Achievements cannot exceed 2000 characters'],
      default: '',
    },
    status: {
      type: String,
      enum: { values: ['draft', 'final'], message: 'Status must be draft or final' },
      default: 'draft',
    },
  },
  { timestamps: true },
);

semesterReportSchema.index({ studentId: 1, semester: 1 }, { unique: true });

module.exports = mongoose.model('SemesterReport', semesterReportSchema);
