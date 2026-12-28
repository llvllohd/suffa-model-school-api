const Category = require('./category.model');
const Subject = require('../subjects/subject.model');
const LessonMark = require('../lessonMarks/lessonMark.model');
const Lesson = require('../lessons/lesson.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { sanitizeMasterRecord } = require('@/utils/sanitize');

// Is this category used anywhere - same check for type change and delete
// 1. Subject defaults - Subject.defaultCategories.categoryId
// 2. LessonMark - categoryMarks.<categoryId> (entered marks reference this category)
// 3. Lesson - categories.categoryId
const isCategoryUsed = async (categoryId) => {
  const [usedInSubject, usedInLessonMark, usedInLesson] = await Promise.all([
    Subject.exists({ 'defaultCategories.categoryId': categoryId, isActive: true }),
    LessonMark.exists({ [`categoryMarks.${categoryId}`]: { $exists: true } }),
    Lesson.exists({ 'categories.categoryId': categoryId, isActive: true }),
  ]);
  return Boolean(usedInSubject || usedInLessonMark || usedInLesson);
};

// POST /api/v1/categories - Admin Only
exports.createCategory = async (req, res, next) => {
  const { name, fullForm, type } = req.body;
  // No duplicate check - Model index throws 11000 -> errorHandler -> 409
  const category = await Category.create({
    name,
    ...(fullForm !== undefined ? { fullForm } : {}),
    ...(type !== undefined ? { type } : {}),
  });
  return ApiResponse.send(
    res,
    201,
    { category: sanitizeMasterRecord(category, 'category') },
    'Category created successfully',
  );
};

// GET /api/v1/categories - All logged-in users
exports.getCategories = async (req, res, next) => {
  const categories = await Category.find({ isActive: true }).sort({ name: 1 }).lean();
  const sanitized = categories.map((category) => sanitizeMasterRecord(category, 'category'));
  return ApiResponse.send(res, 200, { categories: sanitized }, 'Categories fetched successfully');
};

// GET /api/v1/categories/:id
exports.getCategoryById = async (req, res, next) => {
  const category = await Category.findById(req.params.id).lean();
  if (!category || !category.isActive) {
    return next(new ApiError('Category not found', 404));
  }
  return ApiResponse.send(
    res,
    200,
    { category: sanitizeMasterRecord(category, 'category') },
    'Category fetched successfully',
  );
};

// PATCH /api/v1/categories/:id - Admin Only
exports.updateCategory = async (req, res, next) => {
  const { name, fullForm, type } = req.body; // isActive NOT allowed here
  const category = await Category.findOne({ _id: req.params.id, isActive: true });
  if (!category) return next(new ApiError('Category not found', 404));

  const typeChanged = type !== undefined && type !== category.type;

  if (typeChanged) {
    // Type is the identity of a Category. Lessons and Subjects read it
    // through populate, so changing it would silently change how marks
    // are entered wherever this category is already used.
    if (await isCategoryUsed(category._id)) {
      return next(new ApiError('Cannot change category type - it is already in use', 409));
    }
  }

  // A rename needs no propagation. Nothing stores a copy of the name,
  // Subjects and Lessons both read it from here.
  if (name !== undefined) category.name = name;
  if (fullForm !== undefined) category.fullForm = fullForm;
  if (type !== undefined) category.type = type;
  await category.save(); // runValidators via save, duplicate -> 11000 -> 409

  return ApiResponse.send(
    res,
    200,
    { category: sanitizeMasterRecord(category, 'category') },
    'Category updated successfully',
  );
};

// DELETE /api/v1/categories/:id - Soft Delete - Admin Only
exports.deleteCategory = async (req, res, next) => {
  const category = await Category.findById(req.params.id);
  if (!category || !category.isActive) {
    // Already deleted = 404, not success
    return next(new ApiError('Category not found', 404));
  }

  // USED check - Category in use cannot be deleted, otherwise history breaks
  if (await isCategoryUsed(category._id)) {
    return next(
      new ApiError(
        'Cannot delete category. It is already used in Subject, LessonMark or Lesson.',
        409,
      ),
    );
  }

  await category.softDelete(req.user.id); // isDeleted + deletedAt + deletedBy, isActive=false
  return ApiResponse.send(res, 200, null, 'Category deleted successfully');
};
