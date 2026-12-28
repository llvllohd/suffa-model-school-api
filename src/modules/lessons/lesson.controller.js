const Lesson = require('./lesson.model');
const LessonMark = require('../lessonMarks/lessonMark.model');
const Subject = require('../subjects/subject.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const paginate = require('@/utils/paginate');
const { sanitizeMasterRecord } = require('@/utils/sanitize');
const {
  sameIds,
  validateLessonScope,
  applicableLessonFilter,
  loadSectionClassMap,
  scopesOverlap,
  isLessonApplicable,
  assertCanManageLesson,
  assertCanManageLessonScope,
  assertCanViewLesson,
  getTeacherLessonFilter,
  normalizeAndValidateCategories,
  populateLesson,
  getFormattedLessonById,
} = require('./lesson.helper');

const hasLessonMarks = async (lessonId) => Boolean(await LessonMark.exists({ lessonId }));

// Order must be unique only where lesson scopes overlap.
// Class 5-A Lesson 1 and Class 5-B Lesson 1 are allowed together.
// All-classes Lesson 1 and Class 5 Lesson 1 are not allowed together,
// because both apply to Class 5.
// Section to class mapping is loaded from DB for correct overlap check.
const assertOrderIsFree = async ({
  subjectId,
  semester,
  order,
  academicYear,
  classIds,
  sectionIds,
  excludeId,
}) => {
  const candidates = await Lesson.find({
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    subjectId,
    semester,
    order,
    academicYear,
    isActive: true,
  })
    .select('classIds sectionIds')
    .lean();

  if (candidates.length === 0) return;

  const allSectionIds = [
    ...(sectionIds || []),
    ...candidates.flatMap((candidate) => candidate.sectionIds || []),
  ];
  const sectionClassMap = await loadSectionClassMap(allSectionIds);

  const hasOverlap = candidates.some((candidate) =>
    scopesOverlap(candidate, { classIds, sectionIds }, sectionClassMap),
  );
  if (hasOverlap) {
    throw new ApiError(
      `Lesson order ${order} already exists for this Subject, Semester, Academic Year and class/section`,
      409,
    );
  }
};

exports.createLesson = async (req, res, next) => {
  const {
    subjectId,
    name,
    shortName,
    order,
    semester,
    calendarMonth,
    academicYear,
    categories,
    classIds,
    sectionIds,
  } = req.body;

  const subject = await Subject.findOne({ _id: subjectId, isActive: true }).lean();
  if (!subject) return next(new ApiError('Subject not found or inactive', 404));

  await assertCanManageLesson(req.user, subjectId, semester);

  // Empty classIds means all classes, empty sectionIds means all sections
  const scope = await validateLessonScope(classIds || [], sectionIds || []);
  await assertCanManageLessonScope(req.user, subjectId, semester, scope);
  await assertOrderIsFree({
    subjectId,
    semester,
    order,
    academicYear,
    classIds: scope.classIds,
    sectionIds: scope.sectionIds,
  });

  const normalizedCategories = await normalizeAndValidateCategories(categories);
  const totalMax = normalizedCategories.reduce((sum, category) => sum + category.maxMarks, 0);

  const created = await Lesson.create({
    subjectId,
    name,
    shortName,
    order,
    semester,
    calendarMonth,
    academicYear,
    classIds: scope.classIds,
    sectionIds: scope.sectionIds,
    categories: normalizedCategories,
    totalMax,
  });

  return ApiResponse.send(
    res,
    201,
    { lesson: await getFormattedLessonById(created._id) },
    'Lesson created successfully',
  );
};

exports.getLessons = async (req, res, next) => {
  const filter = { isActive: true };
  if (req.query.subjectId) filter.subjectId = req.query.subjectId;
  if (req.query.semester) filter.semester = Number(req.query.semester);
  if (req.query.calendarMonth) filter.calendarMonth = Number(req.query.calendarMonth);
  if (req.query.academicYear) filter.academicYear = Number(req.query.academicYear);

  // Use $and so teacher filter and scope filter do not overwrite each other,
  // because both filters use $or internally
  const andFilters = [];

  // If classId and sectionId are sent, return only lessons applicable to them.
  // This includes all-classes lessons and lessons for that exact class/section.
  // Validator requires classId and sectionId together.
  const scopeFilter = applicableLessonFilter(req.query.classId, req.query.sectionId);
  if (scopeFilter.$and) andFilters.push(...scopeFilter.$and);

  // Admin sees everything. Teacher sees global lessons, class-wide lessons
  // of allocated class, and section lessons of allocated section only.
  const teacherFilter = await getTeacherLessonFilter(req.user);
  if (teacherFilter) andFilters.push(teacherFilter);

  if (andFilters.length > 0) filter.$and = andFilters;

  const result = await paginate(Lesson, filter, {
    page: req.query.page,
    limit: req.query.limit,
    sort: { academicYear: 1, semester: 1, order: 1 },
    populate: populateLesson,
  });

  return ApiResponse.send(
    res,
    200,
    {
      lessons: result.data.map((lesson) => sanitizeMasterRecord(lesson, 'lesson')),
      pagination: {
        total: result.total,
        page: result.page,
        pages: result.pages,
        limit: result.limit,
        hasNextPage: result.hasNextPage,
        hasPrevPage: result.hasPrevPage,
      },
    },
    'Lessons fetched successfully',
  );
};

exports.getLessonById = async (req, res, next) => {
  const lesson = await getFormattedLessonById(req.params.id);
  if (!lesson) return next(new ApiError('Lesson not found', 404));
  // Teacher can view only global, allocated class-wide, or allocated section lesson
  await assertCanViewLesson(req.user, lesson);
  return ApiResponse.send(res, 200, { lesson }, 'Lesson fetched successfully');
};

exports.updateLesson = async (req, res, next) => {
  const lesson = await Lesson.findOne({ _id: req.params.id, isActive: true });
  if (!lesson) return next(new ApiError('Lesson not found', 404));

  await assertCanManageLesson(req.user, lesson.subjectId, lesson.semester);
  // Teacher cannot edit another section lesson or global lesson.
  // Admin can edit every lesson.
  await assertCanManageLessonScope(req.user, lesson.subjectId, lesson.semester, {
    classIds: lesson.classIds || [],
    sectionIds: lesson.sectionIds || [],
  });

  // Teacher cannot move lesson to another subject or semester.
  // Only admin can do that, even when no marks exist.
  if (req.user.role === 'teacher') {
    if (
      req.body.subjectId !== undefined &&
      String(req.body.subjectId) !== String(lesson.subjectId)
    ) {
      return next(new ApiError('Only admin can change Subject of a Lesson', 403));
    }
    if (req.body.semester !== undefined && Number(req.body.semester) !== lesson.semester) {
      return next(new ApiError('Only admin can change Semester of a Lesson', 403));
    }
  }

  const scopeSent = req.body.classIds !== undefined || req.body.sectionIds !== undefined;
  const mergedScope = scopeSent
    ? await validateLessonScope(
        req.body.classIds !== undefined ? req.body.classIds : lesson.classIds,
        req.body.sectionIds !== undefined ? req.body.sectionIds : lesson.sectionIds,
      )
    : {
        classIds: (lesson.classIds || []).map(String),
        sectionIds: (lesson.sectionIds || []).map(String),
      };

  // Sending same scope again is not a scope change
  const scopeChanged =
    scopeSent &&
    (!sameIds(mergedScope.classIds, lesson.classIds || []) ||
      !sameIds(mergedScope.sectionIds, lesson.sectionIds || []));
  const newScope = mergedScope;

  const marksExist = await hasLessonMarks(lesson._id);
  if (marksExist) {
    // Month and year are locked too, changing them would move the Lesson
    // to another monthly report after marks were already entered.
    const lockedFields = [
      ['subjectId', 'Subject'],
      ['semester', 'Semester'],
      ['order', 'Order'],
      ['calendarMonth', 'Calendar month'],
      ['academicYear', 'Academic year'],
    ];
    for (const [field, label] of lockedFields) {
      if (req.body[field] !== undefined && String(req.body[field]) !== String(lesson[field])) {
        return next(new ApiError(`Cannot change ${label} - Lesson marks already exist`, 409));
      }
    }
    // After marks exist a teacher may only rename the Lesson.
    if (req.user.role === 'teacher' && req.body.categories !== undefined) {
      return next(new ApiError('Cannot change categories - Lesson marks already exist', 409));
    }
    if (req.user.role === 'teacher' && scopeChanged) {
      return next(new ApiError('Cannot change class/section - Lesson marks already exist', 409));
    }

    // Admin may widen scope after marks exist, but may not narrow it
    // to exclude a class/section that already has marks.
    // LessonMark classId/sectionId is the snapshot of where marks were entered.
    if (scopeChanged) {
      const markScopes = await LessonMark.find({ lessonId: lesson._id })
        .select('classId sectionId')
        .lean();
      const excluded = markScopes.some(
        (mark) => !isLessonApplicable(newScope, mark.classId, mark.sectionId),
      );
      if (excluded) {
        return next(
          new ApiError(
            'Cannot change class/section - marks already exist for a class/section outside the new scope',
            409,
          ),
        );
      }
    }
  }

  if (req.body.subjectId !== undefined || req.body.semester !== undefined) {
    await assertCanManageLesson(
      req.user,
      req.body.subjectId ?? lesson.subjectId,
      req.body.semester ?? lesson.semester,
    );
  }

  if (scopeChanged) {
    await assertCanManageLessonScope(
      req.user,
      req.body.subjectId ?? lesson.subjectId,
      req.body.semester ?? lesson.semester,
      newScope,
    );
  }

  if (req.body.subjectId !== undefined) {
    const subject = await Subject.findOne({ _id: req.body.subjectId, isActive: true }).lean();
    if (!subject) return next(new ApiError('Subject not found or inactive', 404));
  }

  await assertOrderIsFree({
    subjectId: req.body.subjectId ?? lesson.subjectId,
    semester: req.body.semester ?? lesson.semester,
    order: req.body.order ?? lesson.order,
    academicYear: req.body.academicYear ?? lesson.academicYear,
    classIds: newScope.classIds,
    sectionIds: newScope.sectionIds,
    excludeId: lesson._id,
  });

  if (req.body.categories !== undefined) {
    const normalizedCategories = await normalizeAndValidateCategories(req.body.categories);

    if (marksExist) {
      const oldCategories = new Map(
        lesson.categories.map((category) => [String(category.categoryId), category]),
      );
      const newIds = new Set(normalizedCategories.map((category) => String(category.categoryId)));
      if (
        newIds.size !== oldCategories.size ||
        [...oldCategories.keys()].some((categoryId) => !newIds.has(categoryId))
      ) {
        return next(
          new ApiError('Cannot add or remove categories - Lesson marks already exist', 409),
        );
      }
      for (const category of normalizedCategories) {
        const old = oldCategories.get(String(category.categoryId));
        if (old.maxMarks !== category.maxMarks) {
          return next(new ApiError('Cannot change maxMarks - Lesson marks already exist', 409));
        }
        // A changed guide would silently re-mark times already entered.
        // Only the display order may still change.
        const oldGuide = (old.timeGuide || []).map((e) => ({ marks: e.marks, maxTime: e.maxTime }));
        if (JSON.stringify(oldGuide) !== JSON.stringify(category.timeGuide)) {
          return next(new ApiError('Cannot change timeGuide - Lesson marks already exist', 409));
        }
      }
    }

    lesson.categories = normalizedCategories;
    lesson.totalMax = normalizedCategories.reduce((sum, category) => sum + category.maxMarks, 0);
  }

  if (req.body.name !== undefined) lesson.name = req.body.name;
  if (req.body.shortName !== undefined) lesson.shortName = req.body.shortName;
  if (req.body.order !== undefined) lesson.order = req.body.order;
  if (req.body.semester !== undefined) lesson.semester = req.body.semester;
  if (req.body.calendarMonth !== undefined) lesson.calendarMonth = req.body.calendarMonth;
  if (req.body.academicYear !== undefined) lesson.academicYear = req.body.academicYear;
  if (req.body.subjectId !== undefined) lesson.subjectId = req.body.subjectId;
  if (scopeChanged) {
    lesson.classIds = newScope.classIds;
    lesson.sectionIds = newScope.sectionIds;
  }

  await lesson.save();

  return ApiResponse.send(
    res,
    200,
    { lesson: await getFormattedLessonById(lesson._id) },
    'Lesson updated successfully',
  );
};

exports.deleteLesson = async (req, res, next) => {
  const lesson = await Lesson.findOne({ _id: req.params.id, isActive: true });
  if (!lesson) return next(new ApiError('Lesson not found', 404));

  await assertCanManageLesson(req.user, lesson.subjectId, lesson.semester);
  // Teacher cannot delete another section lesson or global lesson.
  // Admin can delete every lesson without marks.
  await assertCanManageLessonScope(req.user, lesson.subjectId, lesson.semester, {
    classIds: lesson.classIds || [],
    sectionIds: lesson.sectionIds || [],
  });

  if (await hasLessonMarks(lesson._id)) {
    return next(new ApiError('Cannot delete Lesson - Lesson marks already exist', 409));
  }

  await lesson.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Lesson deleted successfully');
};
