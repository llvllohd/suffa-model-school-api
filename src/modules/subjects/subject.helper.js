const Subject = require('./subject.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');
const ApiError = require('@/utils/apiError');

// Defaults are a template for new Lessons, so an inactive Category
// is hidden here. A Lesson keeps showing it, marks already exist there.
const populateSubject = (query) =>
  query.populate({
    path: 'defaultCategories.categoryId',
    select: 'name fullForm type',
    match: { isActive: true },
  });

const getFormattedSubjectById = async (id) => {
  const subject = await populateSubject(Subject.findOne({ _id: id, isActive: true })).lean();
  return sanitizeMasterRecord(subject, 'subject');
};

const getTeacherIdOrThrow = async (user) => {
  const teacherId = await getTeacherIdFromUser(user.id);
  if (!teacherId) throw new ApiError('Teacher profile not found', 403);
  return teacherId;
};

// List filter for a teacher - null for admin, who sees everything.
// A teacher with no allocation gets a filter that matches nothing.
const getTeacherSubjectFilter = async (user) => {
  if (user.role === 'admin') return null;
  if (user.role !== 'teacher') return { _id: null };

  const teacherId = await getTeacherIdOrThrow(user);
  const allocations = await SubjectAllocation.find({ mainTeacherId: teacherId, isActive: true })
    .select('subjectId')
    .lean();

  const subjectIds = [...new Set(allocations.map((a) => String(a.subjectId)))];
  if (subjectIds.length === 0) return { _id: null };
  return { _id: { $in: subjectIds } };
};

// Not allocated looks like not found, same as Lesson
const assertCanViewSubject = async (user, subjectId) => {
  if (user.role === 'admin') return;
  if (user.role !== 'teacher') throw new ApiError('Subject not found', 404);

  const teacherId = await getTeacherIdOrThrow(user);
  const allocation = await SubjectAllocation.exists({
    subjectId,
    mainTeacherId: teacherId,
    isActive: true,
  });
  if (!allocation) throw new ApiError('Subject not found', 404);
};

module.exports = {
  populateSubject,
  getFormattedSubjectById,
  getTeacherSubjectFilter,
  assertCanViewSubject,
};
