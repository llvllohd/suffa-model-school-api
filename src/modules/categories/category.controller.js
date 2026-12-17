const Category = require('./category.model');
const Subject = require('../subjects/subject.model');
const SubjectAssignment = require('../subjectAssignments/subjectAssignment.model');
const MarkSheet = require('../markSheets/markSheet.model');
const Lesson = require('../lessons/lesson.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { sanitizeMasterRecord } = require('@/utils/sanitize');

// POST /api/v1/categories - Admin Only
exports.createCategory = async (req, res, next) => {
  const { name, fullForm, type } = req.body;
  // No duplicate check - Model index throws 11000 -> errorHandler -> 409
  const category = await Category.create({
    name,
    ...(fullForm !== undefined ? { fullForm } : {}),
    ...(type !== undefined ? { type } : {}),
  });
  return ApiResponse.send(res, 201, { category: sanitizeMasterRecord(category, 'category') }, 'Category created successfully');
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
  return ApiResponse.send(res, 200, { category: sanitizeMasterRecord(category, 'category') }, 'Category fetched successfully');
};

// PATCH /api/v1/categories/:id - Admin Only
exports.updateCategory = async (req, res, next) => {
  const { name, fullForm, type } = req.body; // isActive NOT allowed here
  const category = await Category.findOne({ _id: req.params.id, isActive: true });
  if (!category) return next(new ApiError('Category not found', 404));

  if (category.type === 'time' && type === 'marks') {
    const lessonUsesTimeCategory = await Lesson.exists({
      isActive: true,
      categories: {
        $elemMatch: {
          categoryId: category._id,
          type: 'time',
          'timeGuide.0': { $exists: true },
        },
      },
    });
    if (lessonUsesTimeCategory) {
      return next(new ApiError('Cannot change category type while a Lesson uses time data', 409));
    }
  }

  if (name !== undefined) category.name = name;
  if (fullForm !== undefined) category.fullForm = fullForm;
  if (type !== undefined) category.type = type;
  await category.save(); // runValidators via save, duplicate -> 11000 -> 409
  return ApiResponse.send(res, 200, { category: sanitizeMasterRecord(category, 'category') }, 'Category updated successfully');
};

// DELETE /api/v1/categories/:id - Soft Delete - Admin Only
exports.deleteCategory = async (req, res, next) => {
  const category = await Category.findById(req.params.id);
  if (!category || !category.isActive) {
    // Already deleted = 404, not success
    return next(new ApiError('Category not found', 404));
  }

  // USED check - Category in use cannot be deleted, otherwise history breaks
  // 1. Subject defaults - Subject.defaultCategories.categoryId
  //    Assignment effectiveCategories are derived from Subject defaults,
  //    so deleting a default category would corrupt past Assignments too.
  // 2. Assignment overrides / removed - categoriesOverride.categoryId, removedCategoryIds
  // 3. MarkSheet - marks.categoryId (entered marks reference this category)
  const [usedInSubject, usedInAssignment, usedInMarkSheet, usedInLesson] = await Promise.all([
    Subject.findOne({ 'defaultCategories.categoryId': category._id, isActive: true }).lean(),
    SubjectAssignment.findOne({
      isActive: true,
      $or: [{ 'categoriesOverride.categoryId': category._id }, { removedCategoryIds: category._id }],
    }).lean(),
    MarkSheet.findOne({ 'marks.categoryId': category._id }).lean(),
    Lesson.findOne({ 'categories.categoryId': category._id, isActive: true }).lean(),
  ]);

  if (usedInSubject || usedInAssignment || usedInMarkSheet || usedInLesson) {
    return next(new ApiError('Cannot delete category. It is already used in Subject, Assignment, MarkSheet or Lesson.', 400));
  }

  await category.softDelete(req.user.id); // isDeleted + deletedAt + deletedBy, isActive=false
  return ApiResponse.send(res, 200, null, 'Category deleted successfully');
};
