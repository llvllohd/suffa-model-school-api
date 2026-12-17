const Section = require('./section.model');
const ClassModel = require('../classes/class.model');
const Student = require('../students/student.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { attachStudentCounts, getActiveSectionById } = require('./section.helper');
const { isUsedInAttendanceAssignments } = require('../teachers/teacher.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');

// POST /api/v1/sections - Admin Only
exports.createSection = async (req, res, next) => {
  const { classId, name } = req.body;
  const classDoc = await ClassModel.findOne({ _id: classId, isActive: true });
  if (!classDoc) return next(new ApiError('Class not found', 404));

  const section = await Section.create({ classId, name });
  return ApiResponse.send(res, 201, { section: sanitizeMasterRecord(section, 'section') }, 'Section created successfully');
};

// GET /api/v1/sections?classId=xxx - Admin, Teacher
exports.getSections = async (req, res, next) => {
  const filter = { isActive: true };
  if (req.query.classId) {
    filter.classId = req.query.classId;
  }
  const sections = await Section.find(filter).sort({ name: 1 }).lean();

  await attachStudentCounts(sections);

  const sanitized = sections.map((section) => sanitizeMasterRecord(section, 'section'));
  return ApiResponse.send(res, 200, { sections: sanitized }, 'Sections fetched successfully');
};

// GET /api/v1/sections/:id
exports.getSectionById = async (req, res, next) => {
  const section = await getActiveSectionById(req.params.id);
  if (!section) {
    return next(new ApiError('Section not found', 404));
  }
  return ApiResponse.send(res, 200, { section: sanitizeMasterRecord(section, 'section') }, 'Section fetched successfully');
};

// PATCH /api/v1/sections/:id - Admin Only
exports.updateSection = async (req, res, next) => {
  const { classId, name } = req.body;
  const section = await Section.findOne({ _id: req.params.id, isActive: true });
  if (!section) return next(new ApiError('Section not found', 404));

  if (classId && String(section.classId) !== String(classId)) {
    const classDoc = await ClassModel.findOne({ _id: classId, isActive: true });
    if (!classDoc) return next(new ApiError('Class not found', 404));
    section.classId = classId;
  }

  section.name = name;
  await section.save();
  return ApiResponse.send(res, 200, { section: sanitizeMasterRecord(section, 'section') }, 'Section updated successfully');
};

// DELETE /api/v1/sections/:id - Soft Delete - Admin Only
exports.deleteSection = async (req, res, next) => {
  const section = await Section.findById(req.params.id);
  if (!section || !section.isActive) {
    return next(new ApiError('Section not found', 404));
  }

  const usedInStudent = await Student.exists({ sectionId: section._id });
  const usedInAllocation = await SubjectAllocation.exists({
    sectionIds: section._id,
    isActive: true,
  });
  const usedInTeacherAssignment = await isUsedInAttendanceAssignments({ sectionId: section._id });
  if (usedInStudent || usedInAllocation || usedInTeacherAssignment) {
    return next(
      new ApiError(
        'Cannot delete section. It is already used by students, allocations or a teacher attendance assignment.',
        400,
      ),
    );
  }

  await section.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Section deleted successfully');
};
