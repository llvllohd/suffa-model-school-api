const Lesson = require('./lesson.model');
const LessonEntry = require('../lessonEntries/lessonEntry.model');
const Subject = require('../subjects/subject.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const paginate = require('@/utils/paginate');
const { sanitizeMasterRecord } = require('@/utils/sanitize');
const {
  assertCanManageLesson,
  assertCanViewLesson,
  getTeacherLessonFilter,
  normalizeAndValidateCategories,
  populateLesson,
  getFormattedLessonById,
} = require('./lesson.helper');

const hasLessonEntries = async (lessonId) => Boolean(await LessonEntry.exists({ lessonId }));

// Same message on create and update - the index alone only says duplicate
const assertOrderIsFree = async ({ subjectId, semester, order, academicYear, excludeId }) => {
  const existing = await Lesson.exists({
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    subjectId,
    semester,
    order,
    academicYear,
    isActive: true,
  });
  if (existing) {
    throw new ApiError(
      `Lesson order ${order} already exists for this Subject, Semester and Academic Year`,
      409,
    );
  }
};

exports.createLesson = async (req, res, next) => {
  const { subjectId, name, shortName, order, semester, calendarMonth, academicYear, categories } =
    req.body;

  const subject = await Subject.findOne({ _id: subjectId, isActive: true }).lean();
  if (!subject) return next(new ApiError('Subject not found or inactive', 404));

  await assertCanManageLesson(req.user, subjectId, semester);
  await assertOrderIsFree({ subjectId, semester, order, academicYear });

  const normalizedCategories = await normalizeAndValidateCategories(categories);
  const totalMax = normalizedCategories.reduce((sum, category) => sum + category.maxMarks, 0);

  // Duplicate order in a race - Model index throws 11000 -> errorHandler -> 409
  const created = await Lesson.create({
    subjectId,
    name,
    shortName,
    order,
    semester,
    calendarMonth,
    academicYear,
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

  // Admin sees everything, a teacher only their allocated Subject and semester
  const teacherFilter = await getTeacherLessonFilter(req.user);
  if (teacherFilter) Object.assign(filter, teacherFilter);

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
  await assertCanViewLesson(req.user, lesson.subject._id, lesson.semester);
  return ApiResponse.send(res, 200, { lesson }, 'Lesson fetched successfully');
};

exports.updateLesson = async (req, res, next) => {
  const lesson = await Lesson.findOne({ _id: req.params.id, isActive: true });
  if (!lesson) return next(new ApiError('Lesson not found', 404));

  await assertCanManageLesson(req.user, lesson.subjectId, lesson.semester);

  const entriesExist = await hasLessonEntries(lesson._id);
  if (entriesExist) {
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
        return next(new ApiError(`Cannot change ${label} - Lesson entries already exist`, 409));
      }
    }
    // After entries exist a teacher may only rename the Lesson.
    if (req.user.role === 'teacher' && req.body.categories !== undefined) {
      return next(new ApiError('Cannot change categories - Lesson entries already exist', 409));
    }
  }

  if (req.body.subjectId !== undefined || req.body.semester !== undefined) {
    await assertCanManageLesson(
      req.user,
      req.body.subjectId ?? lesson.subjectId,
      req.body.semester ?? lesson.semester,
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
    excludeId: lesson._id,
  });

  if (req.body.categories !== undefined) {
    const normalizedCategories = await normalizeAndValidateCategories(req.body.categories);

    if (entriesExist) {
      const oldCategories = new Map(
        lesson.categories.map((category) => [String(category.categoryId), category]),
      );
      const newIds = new Set(normalizedCategories.map((category) => String(category.categoryId)));
      if (
        newIds.size !== oldCategories.size ||
        [...oldCategories.keys()].some((categoryId) => !newIds.has(categoryId))
      ) {
        return next(
          new ApiError('Cannot add or remove categories - Lesson entries already exist', 409),
        );
      }
      for (const category of normalizedCategories) {
        const old = oldCategories.get(String(category.categoryId));
        if (old.maxMarks !== category.maxMarks) {
          return next(new ApiError('Cannot change maxMarks - Lesson entries already exist', 409));
        }
        // A changed guide would silently re-mark times already entered.
        // Only the display order may still change.
        const oldGuide = (old.timeGuide || []).map((e) => ({ marks: e.marks, maxTime: e.maxTime }));
        if (JSON.stringify(oldGuide) !== JSON.stringify(category.timeGuide)) {
          return next(new ApiError('Cannot change timeGuide - Lesson entries already exist', 409));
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

  // Duplicate order in a race - Model index throws 11000 -> errorHandler -> 409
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

  if (await hasLessonEntries(lesson._id)) {
    return next(new ApiError('Cannot delete Lesson - Lesson entries already exist', 409));
  }

  await lesson.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Lesson deleted successfully');
};
