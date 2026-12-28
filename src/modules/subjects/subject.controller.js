const Subject = require('./subject.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const Lesson = require('../lessons/lesson.model');
const Category = require('../categories/category.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const {
  populateSubject,
  getFormattedSubjectById,
  getTeacherSubjectFilter,
  assertCanViewSubject,
} = require('./subject.helper');
const { sanitizeMasterRecord } = require('@/utils/sanitize');

// Helper - Shared by Create + Update
const validateAndNormalizeCategories = async (defaultCategories) => {
  if (!defaultCategories) return undefined;

  // No duplicate category in same Subject
  const ids = defaultCategories.map((c) => String(c.categoryId));
  if (new Set(ids).size !== ids.length) {
    throw new ApiError('Duplicate category in defaultCategories', 400);
  }

  // No duplicate order - If order sent
  const orders = defaultCategories.filter((c) => c.order !== undefined).map((c) => c.order);
  if (new Set(orders).size !== orders.length) {
    throw new ApiError('Duplicate order in defaultCategories', 400);
  }

  // All categories must exist + active
  const categories = await Category.find({ _id: { $in: ids }, isActive: true }).lean();
  if (categories.length !== ids.length) {
    throw new ApiError('One or more categories not found or inactive', 404);
  }

  // Auto-assign only free orders, never collide with sent orders
  // [{ A }, { B, order: 1 }] -> A = 2, B = 1
  // [{ A, order: 2 }, { B }] -> A = 2, B = 1
  const usedOrders = new Set(orders);
  let nextOrder = 1;
  return (
    defaultCategories
      .map((c) => {
        if (c.order !== undefined) {
          return { categoryId: c.categoryId, maxMarks: c.maxMarks, order: c.order };
        }
        while (usedOrders.has(nextOrder)) nextOrder++;
        const assigned = nextOrder;
        usedOrders.add(assigned);
        nextOrder++;
        return { categoryId: c.categoryId, maxMarks: c.maxMarks, order: assigned };
      })
      .sort((a, b) => a.order - b.order)
      // Close the gaps, same as Lesson - orders 5 and 9 are stored as 1 and 2
      .map((c, index) => ({ ...c, order: index + 1 }))
  );
};

// POST /api/v1/subjects - Admin Only
exports.createSubject = async (req, res, next) => {
  const { name, displayName, code, defaultCategories } = req.body;
  const normalized = await validateAndNormalizeCategories(defaultCategories);
  // No duplicate check - Model index throws 11000 -> errorHandler -> 409
  const subject = await Subject.create({
    name,
    ...(displayName ? { displayName } : {}),
    ...(code ? { code } : {}),
    defaultCategories: normalized ?? [],
  });
  return ApiResponse.send(
    res,
    201,
    { subject: await getFormattedSubjectById(subject._id) },
    'Subject created successfully',
  );
};

// GET /api/v1/subjects - Admin sees all, a teacher only their allocated Subjects
exports.getSubjects = async (req, res, next) => {
  const filter = { isActive: true };
  const teacherFilter = await getTeacherSubjectFilter(req.user);
  if (teacherFilter) Object.assign(filter, teacherFilter);

  const subjectDocs = await populateSubject(Subject.find(filter).sort({ name: 1 })).lean();
  return ApiResponse.send(
    res,
    200,
    { subjects: subjectDocs.map((s) => sanitizeMasterRecord(s, 'subject')) },
    'Subjects fetched successfully',
  );
};

// GET /api/v1/subjects/:id
exports.getSubjectById = async (req, res, next) => {
  const subject = await getFormattedSubjectById(req.params.id);
  if (!subject) {
    return next(new ApiError('Subject not found', 404));
  }
  await assertCanViewSubject(req.user, subject._id);
  return ApiResponse.send(res, 200, { subject }, 'Subject fetched successfully');
};

// PATCH /api/v1/subjects/:id - Admin Only
exports.updateSubject = async (req, res, next) => {
  const { name, displayName, code, defaultCategories } = req.body; // isActive NOT allowed here
  const subject = await Subject.findOne({ _id: req.params.id, isActive: true });
  if (!subject) return next(new ApiError('Subject not found', 404));

  // Only update what was sent - null clears displayName / code
  if (name !== undefined) subject.name = name;
  if (displayName !== undefined) subject.displayName = displayName ?? undefined;
  if (code !== undefined) subject.code = code ?? undefined;
  if (defaultCategories !== undefined) {
    // Defaults are only a template for new Lessons.
    // Changing them does not touch Lessons that already exist.
    const normalized = await validateAndNormalizeCategories(defaultCategories);
    subject.defaultCategories = normalized ?? [];
  }
  await subject.save(); // runValidators via save, duplicate -> 11000 -> 409
  return ApiResponse.send(
    res,
    200,
    { subject: await getFormattedSubjectById(subject._id) },
    'Subject updated successfully',
  );
};

// DELETE /api/v1/subjects/:id - Soft Delete - Admin Only
exports.deleteSubject = async (req, res, next) => {
  const subject = await Subject.findById(req.params.id);
  if (!subject || !subject.isActive) {
    // Already deleted = 404, not success
    return next(new ApiError('Subject not found', 404));
  }

  // BLOCK - Subject is used in an active Allocation or a Lesson
  // Deleting would orphan the Allocation, its Lesson marks and Lessons
  const [usedInAllocation, usedInLesson] = await Promise.all([
    SubjectAllocation.exists({ subjectId: subject._id, isActive: true }),
    Lesson.exists({ subjectId: subject._id, isActive: true }),
  ]);
  if (usedInAllocation) {
    return next(
      new ApiError('Cannot delete Subject - It is already used in an active Allocation', 409),
    );
  }
  if (usedInLesson) {
    return next(new ApiError('Cannot delete Subject - It is already used in a Lesson', 409));
  }

  await subject.softDelete(req.user.id); // isDeleted + deletedAt + deletedBy, isActive=false
  return ApiResponse.send(res, 200, null, 'Subject deleted successfully');
};
