const ClassModel = require('./class.model');
const Section = require('../sections/section.model');
const Student = require('../students/student.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const StudentAttendance = require('../studentAttendance/studentAttendance.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { attachSectionCounts, getActiveClassById } = require('./class.helper');
const { isUsedInAttendanceAssignments } = require('../teachers/teacher.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');

// POST /api/v1/classes - Admin Only
exports.createClass = async (req, res, next) => {
  const { name, description } = req.body; // Whitelist
  // No duplicate check - Model index throws 11000 -> errorHandler -> 409
  const classDoc = await ClassModel.create({ name, description });
  return ApiResponse.send(res, 201, { class: sanitizeMasterRecord(classDoc, 'class') }, 'Class created successfully');
};

// GET /api/v1/classes - All logged-in users
exports.getClasses = async (req, res, next) => {
  // Numeric-aware sort - "1, 2, ... 10" - Without this, "10" comes before "2" (string sort)
  const classes = await ClassModel.find({ isActive: true })
    .collation({ locale: 'en', numericOrdering: true })
    .sort({ name: 1 })
    .lean();

  // ✅ OPTIMISED: sectionCount helper se — 1 $group query, saari classes ke liye
  await attachSectionCounts(classes);

  const sanitized = classes.map((classDoc) => sanitizeMasterRecord(classDoc, 'class'));
  return ApiResponse.send(res, 200, { classes: sanitized }, 'Classes fetched successfully');
};

// GET /api/v1/classes/:id
exports.getClassById = async (req, res, next) => {
  const classDoc = await getActiveClassById(req.params.id);
  if (!classDoc) {
    return next(new ApiError('Class not found', 404));
  }
  return ApiResponse.send(res, 200, { class: sanitizeMasterRecord(classDoc, 'class') }, 'Class fetched successfully');
};

// PATCH /api/v1/classes/:id - Admin Only
exports.updateClass = async (req, res, next) => {
  const { name, description } = req.body; // isActive NOT allowed here
  const classDoc = await ClassModel.findOne({ _id: req.params.id, isActive: true });
  if (!classDoc) return next(new ApiError('Class not found', 404));

  if (name !== undefined) classDoc.name = name;
  if (description !== undefined) classDoc.description = description;
  await classDoc.save(); // runValidators via save, duplicate -> 11000 -> 409
  return ApiResponse.send(res, 200, { class: sanitizeMasterRecord(classDoc, 'class') }, 'Class updated successfully');
};

// DELETE /api/v1/classes/:id - Soft Delete - Admin Only
exports.deleteClass = async (req, res, next) => {
  const classDoc = await ClassModel.findById(req.params.id);
  if (!classDoc || !classDoc.isActive) {
    // Already deleted = 404, not success
    return next(new ApiError('Class not found', 404));
  }

  // USED check - Class in use cannot be deleted, otherwise history breaks
  // 1. Section - Section.classId
  // 2. Student - Student.classId (student is enrolled in this class)
  // 3. SubjectAllocation - Allocation.classId (Assignment is linked via Allocation,
  //    so blocking Allocation also blocks Assignment indirectly)
  // 4. StudentAttendance - Attendance.classId (past attendance history)
  // 5. Teacher.attendanceAssignments - an active teacher is assigned to take attendance for this class
  const [usedInSection, usedInStudent, usedInAllocation, usedInAttendance, usedInTeacherAssignment] = await Promise.all([
    Section.findOne({ classId: classDoc._id, isActive: true }).lean(),
    Student.findOne({ classId: classDoc._id }).lean(),
    SubjectAllocation.findOne({ classId: classDoc._id, isActive: true }).lean(),
    StudentAttendance.findOne({ classId: classDoc._id }).lean(),
    isUsedInAttendanceAssignments({ classId: classDoc._id }),
  ]);

  if (usedInSection || usedInStudent || usedInAllocation || usedInAttendance || usedInTeacherAssignment) {
    return next(
      new ApiError(
        'Cannot delete class. It is already used in Section, Student, Allocation, Attendance or a teacher attendance assignment.',
        400,
      ),
    );
  }

  await classDoc.softDelete(req.user.id); // isDeleted + deletedAt + deletedBy, isActive=false
  return ApiResponse.send(res, 200, null, 'Class deleted successfully');
};
