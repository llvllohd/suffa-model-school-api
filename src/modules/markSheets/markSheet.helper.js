const MarkSheet = require('./markSheet.model');
const SubjectAssignment = require('../subjectAssignments/subjectAssignment.model');
const ApiError = require('@/utils/apiError');
const { formatTeacher } = require('../teachers/teacher.helper');

// Build effective categories map - categoryId -> { name, maxMarks, order }
// Marks always use the category snapshot captured by the assignment.
const getAssignmentEffectiveMap = async (assignmentId, { allowCompleted = false, session = null } = {}) => {
  const assignment = await SubjectAssignment.findOne({ _id: assignmentId, isActive: true })
    .session(session)
    .populate('allocationId', 'subjectId classId sectionIds semesters')
    .lean();

  if (!assignment) throw new ApiError('Assignment not found', 404);
  if (!allowCompleted && assignment.status === 'completed') throw new ApiError('Completed assignment marks cannot be edited', 400);

  const map = new Map();
  if (!Array.isArray(assignment.effectiveCategoriesSnapshot)) {
    throw new ApiError('Assignment category snapshot is missing', 500);
  }
  assignment.effectiveCategoriesSnapshot.forEach((category) => {
    const id = String(category.categoryId);
    map.set(id, {
      categoryId: category.categoryId,
      name: category.name,
      maxMarks: category.maxMarks,
      order: category.order,
    });
  });

  return { assignment, effectiveMap: map };
};

// Validate marks array - all effective categories must have marks, no extra category
const validateMarks = (marks, effectiveMap) => {
  const seen = new Set();
  marks.forEach((m) => {
    const id = String(m.categoryId);
    if (seen.has(id)) throw new ApiError('Duplicate category in marks', 400);
    seen.add(id);
    const effective = effectiveMap.get(id);
    if (!effective) throw new ApiError('Category is not part of this assignment', 400);
    if (m.obtainedMarks > effective.maxMarks) {
      throw new ApiError(`Obtained marks cannot exceed max marks (${effective.maxMarks}) for ${effective.name}`, 400);
    }
  });
  if (seen.size !== effectiveMap.size) {
    throw new ApiError('Marks for all categories are required', 400);
  }
  // Snapshot maxMarks from assignment, never trust client sent maxMarks
  return marks.map((m) => ({
    categoryId: m.categoryId,
    obtainedMarks: m.obtainedMarks,
    maxMarks: effectiveMap.get(String(m.categoryId)).maxMarks,
  }));
};

// Month key - "2026-11" from calendarMonth + academicYear
const getMonthKey = (assignment) => {
  const month = String(assignment.calendarMonth).padStart(2, '0');
  return `${assignment.academicYear}-${month}`;
};

const formatMarkSheet = (doc) => {
  if (!doc) return null;
  const { assignmentId, studentId, enteredByTeacherId, __v, ...rest } = doc;
  return {
    ...rest,
    assignment: assignmentId
      ? {
          _id: assignmentId._id,
          semester: assignmentId.semester,
          calendarMonth: assignmentId.calendarMonth,
          academicYear: assignmentId.academicYear,
          status: assignmentId.status,
        }
      : null,
    student: studentId,
    enteredByTeacher: formatTeacher(enteredByTeacherId),
    marks: (doc.marks || []).map((m) => ({
      categoryId: m.categoryId?._id || m.categoryId,
      name: m.categoryId?.name || null,
      obtainedMarks: m.obtainedMarks,
      maxMarks: m.maxMarks,
    })),
  };
};

const populateMarkSheet = (query) =>
  query
    .populate('assignmentId', 'semester calendarMonth academicYear status')
    .populate({
      path: 'studentId',
      select: 'rollNumber classId sectionId userId',
      // Marks are history - a soft-deleted student / teacher must still show their name (withDeleted)
      populate: { path: 'userId', select: 'name phone email', options: { withDeleted: true } },
    })
    .populate({ path: 'marks.categoryId', select: 'name' })
    .populate({
      path: 'enteredByTeacherId',
      populate: { path: 'userId', select: 'name email phone role avatar isActive', options: { withDeleted: true } },
    });

const getFormattedMarkSheetById = async (id) => {
  const doc = await populateMarkSheet(MarkSheet.findById(id)).lean();
  return formatMarkSheet(doc);
};

module.exports = { getAssignmentEffectiveMap, validateMarks, getMonthKey, formatMarkSheet, populateMarkSheet, getFormattedMarkSheetById };
