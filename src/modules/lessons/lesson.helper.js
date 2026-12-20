const Lesson = require('./lesson.model');
const Category = require('../categories/category.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');
const ApiError = require('@/utils/apiError');

const getTeacherIdOrThrow = async (user) => {
  const teacherId = await getTeacherIdFromUser(user.id);
  if (!teacherId) throw new ApiError('Teacher profile not found', 403);
  return teacherId;
};

// Admin manages every Subject. A teacher manages only the Subject
// allocated to them, and only in that semester.
const assertCanManageLesson = async (user, subjectId, semester) => {
  if (user.role === 'admin') return;
  if (user.role !== 'teacher') throw new ApiError('Not allowed to manage Lessons', 403);

  const teacherId = await getTeacherIdOrThrow(user);
  const allocation = await SubjectAllocation.exists({
    subjectId,
    semesters: semester,
    mainTeacherId: teacherId,
    isActive: true,
  });
  if (!allocation) {
    throw new ApiError('You can manage Lessons only for your allocated Subject', 403);
  }
};

// Reading follows the same boundary. Not allocated looks like not found,
// so a teacher cannot probe which Lessons exist in other Subjects.
const assertCanViewLesson = async (user, subjectId, semester) => {
  if (user.role === 'admin') return;
  if (user.role !== 'teacher') throw new ApiError('Lesson not found', 404);

  const teacherId = await getTeacherIdOrThrow(user);
  const allocation = await SubjectAllocation.exists({
    subjectId,
    semesters: semester,
    mainTeacherId: teacherId,
    isActive: true,
  });
  if (!allocation) throw new ApiError('Lesson not found', 404);
};

// List filter for a teacher - null for admin, who sees everything.
// A teacher with no allocation gets a filter that matches nothing.
const getTeacherLessonFilter = async (user) => {
  if (user.role === 'admin') return null;
  if (user.role !== 'teacher') return { _id: null };

  const teacherId = await getTeacherIdOrThrow(user);
  const allocations = await SubjectAllocation.find({ mainTeacherId: teacherId, isActive: true })
    .select('subjectId semesters')
    .lean();

  const pairs = allocations.flatMap((allocation) =>
    (allocation.semesters || []).map((semester) => ({
      subjectId: allocation.subjectId,
      semester,
    })),
  );
  if (pairs.length === 0) return { _id: null };
  return { $or: pairs };
};

const toSeconds = (time) => {
  const [m, s] = time.split(':').map(Number);
  return m * 60 + s;
};

const validateTimeGuide = (categoryName, maxMarks, guide) => {
  if (!guide || guide.length === 0) {
    throw new ApiError(`Time guide is required for ${categoryName}`, 400);
  }
  const marksSeen = new Set();
  for (const entry of guide) {
    if (entry.marks > maxMarks) {
      throw new ApiError(`Time guide marks cannot exceed maxMarks for ${categoryName}`, 400);
    }
    if (marksSeen.has(entry.marks)) {
      throw new ApiError(`Duplicate marks in time guide for ${categoryName}`, 400);
    }
    marksSeen.add(entry.marks);
  }
  if (!marksSeen.has(maxMarks)) {
    throw new ApiError(`Time guide must include full marks (${maxMarks}) for ${categoryName}`, 400);
  }
  // More marks means less time. A reversed guide gives wrong marks.
  const sorted = [...guide].sort((a, b) => b.marks - a.marks);
  for (let i = 1; i < sorted.length; i++) {
    if (toSeconds(sorted[i].maxTime) <= toSeconds(sorted[i - 1].maxTime)) {
      throw new ApiError(
        `Time guide times must increase as marks decrease for ${categoryName}`,
        400,
      );
    }
  }
  return sorted.map((e) => ({ marks: e.marks, maxTime: e.maxTime }));
};

const normalizeAndValidateCategories = async (categories) => {
  const ids = categories.map((c) => c.categoryId);
  const found = await Category.find({ _id: { $in: ids }, isActive: true })
    .select('_id name type')
    .lean();
  if (found.length !== ids.length) {
    throw new ApiError('One or more categories not found or inactive', 404);
  }

  const orders = categories.filter((c) => c.order !== undefined).map((c) => c.order);
  if (new Set(orders).size !== orders.length) {
    throw new ApiError('Duplicate order in Lesson categories', 400);
  }
  const usedOrders = new Set(orders);
  let nextOrder = 1;

  const categoryMap = new Map(found.map((c) => [String(c._id), c]));
  return (
    categories
      .map((category) => {
        const source = categoryMap.get(String(category.categoryId));
        if (source.type === 'marks' && category.timeGuide?.length) {
          throw new ApiError(`timeGuide is only allowed for time categories: ${source.name}`, 400);
        }
        let order = category.order;
        if (order === undefined) {
          while (usedOrders.has(nextOrder)) nextOrder++;
          order = nextOrder;
          usedOrders.add(order);
          nextOrder++;
        }
        // Name and type are not copied. They belong to Category.
        return {
          categoryId: source._id,
          maxMarks: category.maxMarks,
          order,
          timeGuide:
            source.type === 'time'
              ? validateTimeGuide(source.name, category.maxMarks, category.timeGuide)
              : [],
        };
      })
      .sort((a, b) => a.order - b.order)
      // Close the gaps - orders 5 and 9 are stored as 1 and 2
      .map((category, index) => ({ ...category, order: index + 1 }))
  );
};

const populateLesson = (query) =>
  query
    .populate({
      path: 'subjectId',
      select: 'name displayName code',
      options: { withDeleted: true },
    })
    .populate({
      path: 'categories.categoryId',
      select: 'name fullForm type',
      options: { withDeleted: true },
    });

const getFormattedLessonById = async (id) => {
  const lesson = await populateLesson(Lesson.findOne({ _id: id, isActive: true })).lean();
  return sanitizeMasterRecord(lesson, 'lesson');
};

module.exports = {
  assertCanManageLesson,
  assertCanViewLesson,
  getTeacherLessonFilter,
  normalizeAndValidateCategories,
  populateLesson,
  getFormattedLessonById,
};
