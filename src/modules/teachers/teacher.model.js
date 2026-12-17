const mongoose = require('mongoose');

// Class-sections this teacher may take student attendance for (set by admin).
// Independent of SubjectAllocation - attendance does not depend on teaching a subject.
const attendanceAssignmentSchema = new mongoose.Schema(
  {
    classId: { type: mongoose.Schema.Types.ObjectId, ref: 'Class', required: [true, 'Class id is required'] },
    sectionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Section', required: [true, 'Section id is required'] },
    isClassTeacher: { type: Boolean, default: false },
  },
  { _id: false },
);

const teacherSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User id is required'],
    },
    qualification: {
      type: String,
      trim: true,
      minlength: [1, 'Qualification is required'],
      maxlength: [100, 'Qualification cannot exceed 100 characters'],
    },
    dateOfBirth: {
      type: Date,
      validate: {
        validator: function (v) {
          if (!v) return true;
          return v <= new Date();
        },
        message: 'Date of birth cannot be in future',
      },
    },
    gender: {
      type: String,
      enum: {
        values: ['Male', 'Female'],
        message: 'Gender must be Male or Female',
      },
    },
    address: {
      type: String,
      trim: true,
      minlength: [1, 'Address is required'],
      maxlength: [500, 'Address cannot exceed 500 characters'],
    },
    attendanceAssignments: { type: [attendanceAssignmentSchema], default: [] },
  },
  { timestamps: true },
);

teacherSchema.index({ userId: 1 }, { unique: true });
teacherSchema.index({ qualification: 1 });

module.exports = mongoose.model('Teacher', teacherSchema);
