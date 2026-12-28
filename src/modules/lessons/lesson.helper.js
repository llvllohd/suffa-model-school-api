const Lesson = require('./lesson.model');
const Category = require('../categories/category.model');
const Class = require('../classes/class.model');
const Section = require('../sections/section.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');
const ApiError = require('@/utils/apiError');

const getTeacherIdOrThrow = async (user) => {
  const teacherId = await getTeacherIdFromUser(user.id);
  if (!teacherId) throw new ApiError('Teacher profile not found', 403);
  return teacherId;
};

// Remove duplicate ids and convert all ids to string for comparison
const uniqueIds = (ids = []) => [...new Set((ids || []).map((id) => String(id)))];

// Check if two id lists are same, order does not matter
// Used to detect real scope change in update
const sameIds = (a = [], b = []) => {
  const left = uniqueIds(a).sort();
  const right = uniqueIds(b).sort();
  return left.length === right.length && left.every((id, index) => id === right[index]);
};

// Validate lesson scope before create or update.
// Empty classIds means all classes, empty sectionIds means all sections.
// If sectionIds is filled, classIds must also be filled.
// Every section must belong to one of the selected classes.
// Every selected class must have at least one selected section,
// otherwise that class in classIds has no meaning.
const validateLessonScope = async (classIds = [], sectionIds = []) => {
  const cleanClassIds = uniqueIds(classIds);
  const cleanSectionIds = uniqueIds(sectionIds);

  if (cleanSectionIds.length > 0 && cleanClassIds.length === 0) {
    throw new ApiError('Class is required when section is selected for a Lesson', 400);
  }

  if (cleanClassIds.length > 0) {
    const classCount = await Class.countDocuments({
      _id: { $in: cleanClassIds },
      isActive: true,
    });
    if (classCount !== cleanClassIds.length) {
      throw new ApiError('One or more classes not found or inactive', 404);
    }
  }

  if (cleanSectionIds.length > 0) {
    const sections = await Section.find({
      _id: { $in: cleanSectionIds },
      isActive: true,
    })
      .select('classId')
      .lean();

    if (sections.length !== cleanSectionIds.length) {
      throw new ApiError('One or more sections not found or inactive', 404);
    }

    const selectedClassSet = new Set(cleanClassIds);
    const hasWrongSection = sections.some(
      (section) => !selectedClassSet.has(String(section.classId)),
    );
    if (hasWrongSection) {
      throw new ApiError('Section does not belong to the selected class for this Lesson', 400);
    }

    // Every selected class must have at least one selected section
    const classesWithSection = new Set(sections.map((section) => String(section.classId)));
    const hasClassWithoutSection = cleanClassIds.some(
      (classId) => !classesWithSection.has(classId),
    );
    if (hasClassWithoutSection) {
      throw new ApiError(
        'Every selected class must have at least one selected section for this Lesson',
        400,
      );
    }
  }

  return { classIds: cleanClassIds, sectionIds: cleanSectionIds };
};

// Check if a lesson is applicable to one class and section.
// Empty classIds means all classes, empty sectionIds means all sections.
const isLessonApplicable = (lesson, classId, sectionId) => {
  const classIds = uniqueIds(lesson.classIds || []);
  const sectionIds = uniqueIds(lesson.sectionIds || []);
  const classAllowed = classIds.length === 0 || classIds.includes(String(classId));
  const sectionAllowed = sectionIds.length === 0 || sectionIds.includes(String(sectionId));
  return classAllowed && sectionAllowed;
};

// Throw error if lesson is not applicable to this class and section.
// Used before fetching or saving marks, so wrong lesson cannot be entered.
const assertLessonApplicable = (lesson, classId, sectionId) => {
  if (!isLessonApplicable(lesson, classId, sectionId)) {
    throw new ApiError('This Lesson is not applicable to this class and section', 403);
  }
};

// Build MongoDB filter for lessons applicable to a class and section.
// Use this in lesson listing and progress report pending lessons.
const applicableLessonFilter = (classId, sectionId) => {
  const and = [];
  if (classId) {
    and.push({ $or: [{ classIds: { $size: 0 } }, { classIds: classId }] });
  }
  if (sectionId) {
    and.push({ $or: [{ sectionIds: { $size: 0 } }, { sectionIds: sectionId }] });
  }
  return and.length > 0 ? { $and: and } : {};
};

// Load sectionId to classId map for given section ids
// Needed for correct scope overlap check, because section belongs to a class
const loadSectionClassMap = async (sectionIds = []) => {
  const ids = uniqueIds(sectionIds);
  if (ids.length === 0) return new Map();
  const sections = await Section.find({ _id: { $in: ids } })
    .setOptions({ withDeleted: true })
    .select('classId')
    .lean();
  return new Map(sections.map((section) => [String(section._id), String(section.classId)]));
};

// Check if two lesson scopes overlap for at least one class/section.
// Class and section cannot be checked separately, because a section
// belongs to one class. Example: Class 5 all sections and only 6-B
// do not overlap, even though both scopes mention different classes.
// sectionClassMap is sectionId to classId, loaded from DB.
const scopesOverlap = (scopeA, scopeB, sectionClassMap = new Map()) => {
  const classA = uniqueIds(scopeA.classIds || []);
  const classB = uniqueIds(scopeB.classIds || []);
  const sectionA = uniqueIds(scopeA.sectionIds || []);
  const sectionB = uniqueIds(scopeB.sectionIds || []);

  const isGlobalA = classA.length === 0;
  const isGlobalB = classB.length === 0;
  // Global lesson applies to every class and section
  if (isGlobalA || isGlobalB) return true;

  const isSectionSpecificA = sectionA.length > 0;
  const isSectionSpecificB = sectionB.length > 0;

  // Both section specific - overlap only on same section
  if (isSectionSpecificA && isSectionSpecificB) {
    return sectionA.some((id) => sectionB.includes(id));
  }

  // One section specific, other class wide
  // Overlap only if that section belongs to a class in the other scope
  if (isSectionSpecificA && !isSectionSpecificB) {
    return sectionA.some((sectionId) => classB.includes(sectionClassMap.get(sectionId)));
  }
  if (!isSectionSpecificA && isSectionSpecificB) {
    return sectionB.some((sectionId) => classA.includes(sectionClassMap.get(sectionId)));
  }

  // Both class wide - overlap only on same class
  return classA.some((id) => classB.includes(id));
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

// Load teacher allocations for one subject and semester
const getTeacherAllocations = async (user, subjectId, semester) => {
  const teacherId = await getTeacherIdOrThrow(user);
  return SubjectAllocation.find({
    subjectId,
    semesters: semester,
    mainTeacherId: teacherId,
    isActive: true,
  })
    .select('classId sectionIds')
    .lean();
};

// Teacher can create or change a lesson only inside allocated class/sections.
// Only admin can create all-classes or all-sections lesson, because that
// lesson affects classes the teacher is not allocated to.
// This check is also used for existing lesson in update and delete,
// so teacher cannot edit or delete another section lesson.
const assertCanManageLessonScope = async (user, subjectId, semester, scope) => {
  if (user.role === 'admin') return;
  if (user.role !== 'teacher') throw new ApiError('Not allowed to manage Lessons', 403);

  const classIds = uniqueIds(scope.classIds || []);
  const sectionIds = uniqueIds(scope.sectionIds || []);

  if (classIds.length === 0 || sectionIds.length === 0) {
    throw new ApiError('Only admin can manage a Lesson for all classes or all sections', 403);
  }

  const allocations = await getTeacherAllocations(user, subjectId, semester);

  // Every selected section must be covered by teacher allocation
  const sections = await Section.find({ _id: { $in: sectionIds } })
    .setOptions({ withDeleted: true })
    .select('classId')
    .lean();
  const isCovered = sections.every((section) =>
    allocations.some(
      (allocation) =>
        String(allocation.classId) === String(section.classId) &&
        (allocation.sectionIds || []).map(String).includes(String(section._id)),
    ),
  );
  if (!isCovered) {
    throw new ApiError('You can manage Lessons only for your allocated class and section', 403);
  }
};

// Check if teacher can view a lesson based on allocation and lesson scope.
// Teacher can view global lesson, class-wide lesson of allocated class,
// and section lesson of allocated section. Other lessons look not found.
const assertCanViewLesson = async (user, lesson) => {
  if (user.role === 'admin') return;
  if (user.role !== 'teacher') throw new ApiError('Lesson not found', 404);

  const subjectId = lesson.subjectId || lesson.subject?._id;
  const allocations = await getTeacherAllocations(user, subjectId, lesson.semester);
  if (allocations.length === 0) throw new ApiError('Lesson not found', 404);

  const classIds = uniqueIds(lesson.classIds || []);
  const sectionIds = uniqueIds(lesson.sectionIds || []);

  // Global lesson is visible to every allocated teacher of this subject
  if (classIds.length === 0) return;

  const allocatedClassIds = uniqueIds(allocations.map((allocation) => allocation.classId));
  const allocatedSectionIds = uniqueIds(
    allocations.flatMap((allocation) => allocation.sectionIds || []),
  );

  // Section specific lesson - visible only if one section is allocated
  if (sectionIds.length > 0) {
    if (sectionIds.some((id) => allocatedSectionIds.includes(id))) return;
    throw new ApiError('Lesson not found', 404);
  }

  // Class wide lesson - visible only if one class is allocated
  if (classIds.some((id) => allocatedClassIds.includes(id))) return;
  throw new ApiError('Lesson not found', 404);
};

// List filter for a teacher - null for admin, who sees everything.
// Teacher sees global lessons, class-wide lessons of allocated class,
// and section lessons of allocated section, only for allocated
// subject and semester. A teacher with no allocation matches nothing.
const getTeacherLessonFilter = async (user) => {
  if (user.role === 'admin') return null;
  if (user.role !== 'teacher') return { _id: null };

  const teacherId = await getTeacherIdOrThrow(user);
  const allocations = await SubjectAllocation.find({ mainTeacherId: teacherId, isActive: true })
    .select('subjectId semesters classId sectionIds')
    .lean();

  const conditions = allocations.flatMap((allocation) =>
    (allocation.semesters || []).map((semester) => ({
      subjectId: allocation.subjectId,
      semester,
      $or: [
        // Global lesson - all classes, all sections
        { classIds: { $size: 0 } },
        // Class wide lesson of allocated class - all sections of that class
        { classIds: allocation.classId, sectionIds: { $size: 0 } },
        // Section specific lesson of allocated section
        { sectionIds: { $in: allocation.sectionIds || [] } },
      ],
    })),
  );
  if (conditions.length === 0) return { _id: null };
  return { $or: conditions };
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
      path: 'classIds',
      select: 'name',
      options: { withDeleted: true },
    })
    .populate({
      path: 'sectionIds',
      select: 'name classId',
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
  sameIds,
  validateLessonScope,
  isLessonApplicable,
  assertLessonApplicable,
  applicableLessonFilter,
  loadSectionClassMap,
  scopesOverlap,
  assertCanManageLesson,
  assertCanManageLessonScope,
  assertCanViewLesson,
  getTeacherLessonFilter,
  normalizeAndValidateCategories,
  populateLesson,
  getFormattedLessonById,
};
