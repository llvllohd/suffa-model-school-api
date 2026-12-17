const mongoose = require('mongoose');
const Lesson = require('./lesson.model');
const Subject = require('../subjects/subject.model');
const Category = require('../categories/category.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const paginate = require('@/utils/paginate');

const lessonPopulate = (query) =>
  query
    .populate({ path: 'subjectId', select: 'name displayName code', options: { withDeleted: true } })
    .populate({ path: 'categories.categoryId', select: 'name fullForm type', options: { withDeleted: true } });

const normalizeTimeGuides = (guide = []) =>
  guide
    .map((entry) => ({ marks: entry.marks, maxTime: entry.maxTime }))
    .sort((a, b) => b.marks - a.marks);

const normalizeAndValidateCategories = async (categories) => {
  const ids = categories.map((category) => category.categoryId);
  const found = await Category.find({ _id: { $in: ids }, isActive: true })
    .select('_id name type')
    .lean();

  if (found.length !== ids.length) {
    throw new ApiError('One or more categories not found or inactive', 404);
  }

  const categoryMap = new Map(found.map((category) => [String(category._id), category]));
  return categories.map((category) => {
    const source = categoryMap.get(String(category.categoryId));
    if (source.type === 'marks' && category.timeGuide?.length) {
      throw new ApiError(`timeGuide is only allowed for time categories: ${source.name}`, 400);
    }
    return {
      categoryId: source._id,
      name: source.name,
      maxMarks: category.maxMarks,
      type: source.type,
      timeGuide: source.type === 'time' ? normalizeTimeGuides(category.timeGuide) : [],
    };
  });
};

const hasLessonEntries = async (lessonId) => {
  if (!mongoose.models.LessonEntry) return false;
  return Boolean(await mongoose.models.LessonEntry.exists({ lessonId }));
};

exports.createLesson = async (req, res, next) => {
  const { subjectId, name, shortName, order, semester, categories } = req.body;

  const subject = await Subject.findOne({ _id: subjectId, isActive: true }).lean();
  if (!subject) return next(new ApiError('Subject not found or inactive', 404));

  const existing = await Lesson.exists({ subjectId, semester, order, isActive: true });
  if (existing) {
    return next(new ApiError(`Lesson order ${order} already exists for this Subject and Semester`, 409));
  }

  const normalizedCategories = await normalizeAndValidateCategories(categories);
  const totalMax = normalizedCategories.reduce((sum, category) => sum + category.maxMarks, 0);

  try {
    const created = await Lesson.create({
      subjectId,
      name,
      shortName,
      order,
      semester,
      categories: normalizedCategories,
      totalMax,
    });
    const lesson = await lessonPopulate(Lesson.findById(created._id)).lean();
    return ApiResponse.send(res, 201, { lesson }, 'Lesson created successfully');
  } catch (err) {
    if (err.code === 11000) {
      return next(new ApiError(`Lesson order ${order} already exists for this Subject and Semester`, 409));
    }
    throw err;
  }
};

exports.getLessons = async (req, res, next) => {
  const filter = { isActive: true };
  if (req.query.subjectId) filter.subjectId = req.query.subjectId;
  if (req.query.semester) filter.semester = Number(req.query.semester);

  const result = await paginate(Lesson, filter, {
    page: req.query.page,
    limit: req.query.limit,
    sort: { subjectId: 1, semester: 1, order: 1 },
    populate: lessonPopulate,
  });

  return ApiResponse.send(
    res,
    200,
    {
      lessons: result.data,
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
  const lesson = await lessonPopulate(Lesson.findOne({ _id: req.params.id, isActive: true })).lean();
  if (!lesson) return next(new ApiError('Lesson not found', 404));
  return ApiResponse.send(res, 200, { lesson }, 'Lesson fetched successfully');
};

exports.updateLesson = async (req, res, next) => {
  const lesson = await Lesson.findOne({ _id: req.params.id, isActive: true });
  if (!lesson) return next(new ApiError('Lesson not found', 404));

  const entriesExist = await hasLessonEntries(lesson._id);
  if (entriesExist) {
    if (req.body.subjectId !== undefined && String(req.body.subjectId) !== String(lesson.subjectId)) {
      return next(new ApiError('Cannot change Subject - Lesson entries already exist', 409));
    }
    if (req.body.semester !== undefined && Number(req.body.semester) !== lesson.semester) {
      return next(new ApiError('Cannot change Semester - Lesson entries already exist', 409));
    }
  }

  if (req.body.subjectId !== undefined) {
    const subject = await Subject.findOne({ _id: req.body.subjectId, isActive: true }).lean();
    if (!subject) return next(new ApiError('Subject not found or inactive', 404));
  }

  if (req.body.categories !== undefined) {
    const normalizedCategories = await normalizeAndValidateCategories(req.body.categories);

    if (entriesExist) {
      const oldMaxMarks = new Map(
        lesson.categories.map((category) => [String(category.categoryId), category.maxMarks]),
      );
      const newIds = new Set(normalizedCategories.map((category) => String(category.categoryId)));
      if (newIds.size !== oldMaxMarks.size ||
          [...oldMaxMarks.keys()].some((categoryId) => !newIds.has(categoryId))) {
        return next(new ApiError('Cannot add or remove categories - Lesson entries already exist', 409));
      }
      for (const category of normalizedCategories) {
        if (oldMaxMarks.has(String(category.categoryId)) &&
            oldMaxMarks.get(String(category.categoryId)) !== category.maxMarks) {
          return next(new ApiError('Cannot change maxMarks - Lesson entries already exist', 409));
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
  if (req.body.subjectId !== undefined) lesson.subjectId = req.body.subjectId;

  try {
    await lesson.save();
  } catch (err) {
    if (err.code === 11000) {
      return next(new ApiError(`Lesson order ${lesson.order} already exists for this Subject and Semester`, 409));
    }
    throw err;
  }

  const updated = await lessonPopulate(Lesson.findById(lesson._id)).lean();
  return ApiResponse.send(res, 200, { lesson: updated }, 'Lesson updated successfully');
};

exports.deleteLesson = async (req, res, next) => {
  if (mongoose.models.LessonEntry) {
    const hasEntries = await mongoose.models.LessonEntry.exists({ lessonId: req.params.id });
    if (hasEntries) {
      return next(new ApiError('Cannot delete Lesson - Lesson entries already exist', 409));
    }
  }

  const lesson = await Lesson.findOne({ _id: req.params.id, isActive: true });
  if (!lesson) return next(new ApiError('Lesson not found', 404));
  await lesson.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Lesson deleted successfully');
};
