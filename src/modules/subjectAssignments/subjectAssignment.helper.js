const SubjectAssignment = require('./subjectAssignment.model');
const Category = require('../categories/category.model');
const ApiError = require('@/utils/apiError');
const { formatTeacher } = require('../teachers/teacher.helper');

// Calendar Month -> Label - monthLabel is NOT stored in DB, derived from calendarMonth
const MONTH_LABELS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const getMonthLabel = (calendarMonth) => MONTH_LABELS[calendarMonth] || null;

// Validate + normalize `categoriesOverride` / `removedCategoryIds` against Subject defaults.
// Returns `{ normalized, removed }` - both `undefined` if nothing was sent.
const validateAndNormalizeCategoriesOverride = async (categoriesOverride, removedCategoryIds, subjectDefaults = []) => {
  if (categoriesOverride === undefined && removedCategoryIds === undefined) {
    return { normalized: undefined, removed: undefined };
  }

  const override = categoriesOverride || [];
  const removed = removedCategoryIds || [];

  const ids = override.map((c) => String(c.categoryId));
  if (new Set(ids).size !== ids.length) {
    throw new ApiError('Duplicate category in categoriesOverride', 400);
  }

  const removedIds = removed.map((id) => String(id?._id || id));
  if (new Set(removedIds).size !== removedIds.length) {
    throw new ApiError('Duplicate category in removedCategoryIds', 400);
  }

  // A category cannot be in both lists.
  const overlap = ids.filter((id) => removedIds.includes(id));
  if (overlap.length) {
    throw new ApiError('Category cannot be in both categoriesOverride and removedCategoryIds', 400);
  }

  const orders = override.filter((c) => c.order !== undefined).map((c) => c.order);
  if (new Set(orders).size !== orders.length) {
    throw new ApiError('Duplicate order in categoriesOverride', 400);
  }

  const allIds = [...ids, ...removedIds];
  const categories = await Category.find({ _id: { $in: allIds }, isActive: true }).lean();
  if (categories.length !== allIds.length) {
    throw new ApiError('One or more categories not found', 404);
  }

  // Map of default categories - categoryId -> order.
  const defaultOrderMap = new Map();
  (subjectDefaults || []).forEach((d) => {
    if (!d.categoryId) return;
    defaultOrderMap.set(String(d.categoryId?._id || d.categoryId), d.order);
  });

  // Only default categories can be removed - a non-default category has nothing to remove.
  removedIds.forEach((id) => {
    if (!defaultOrderMap.has(id)) {
      throw new ApiError('Only default categories can be removed', 400);
    }
  });

  // Active defaults = defaults minus removed - base for final merged orders.
  const activeDefaultOrderMap = new Map();
  defaultOrderMap.forEach((order, id) => {
    if (!removedIds.includes(id)) activeDefaultOrderMap.set(id, order);
  });

  const finalOrderMap = new Map(activeDefaultOrderMap);
  override.forEach((c) => {
    if (c.order !== undefined) {
      finalOrderMap.set(String(c.categoryId), c.order);
    }
  });
  const finalOrders = [...finalOrderMap.values()];
  if (new Set(finalOrders).size !== finalOrders.length) {
    throw new ApiError('Duplicate order in categoriesOverride - Order already used by a default category', 400);
  }

  const usedOrders = new Set();
  activeDefaultOrderMap.forEach((order, id) => {
    if (!ids.includes(id)) usedOrders.add(order);
  });
  override.forEach((c) => {
    if (c.order === undefined) {
      const kept = defaultOrderMap.get(String(c.categoryId));
      if (kept !== undefined) usedOrders.add(kept);
    }
  });
  orders.forEach((o) => usedOrders.add(o));

  let nextOrder = 1;
  const normalized = override.map((c) => {
    if (c.order !== undefined) {
      return { categoryId: c.categoryId, maxMarks: c.maxMarks, order: c.order };
    }
    const id = String(c.categoryId);
    if (defaultOrderMap.has(id)) {
      return { categoryId: c.categoryId, maxMarks: c.maxMarks, order: defaultOrderMap.get(id) };
    }
    while (usedOrders.has(nextOrder)) nextOrder++;
    const assigned = nextOrder;
    usedOrders.add(assigned);
    nextOrder++;
    return { categoryId: c.categoryId, maxMarks: c.maxMarks, order: assigned };
  });

  return { normalized, removed: removedIds };
};

// Effective category count = (defaults - removed) + new overrides not in defaults.
const getEffectiveCategoryCount = (subjectDefaults, normalized, removed) => {
  const defaultIds = (subjectDefaults || []).filter((d) => d.categoryId).map((d) => String(d.categoryId?._id || d.categoryId));
  const removedSet = new Set((removed || []).map(String));
  const activeDefaultsCount = defaultIds.filter((id) => !removedSet.has(id)).length;
  const newOverrideCount = (normalized || []).filter((c) => !defaultIds.includes(String(c.categoryId))).length;
  return activeDefaultsCount + newOverrideCount;
};

const buildEffectiveCategoriesSnapshot = async (subjectDefaults, normalized, removed) => {
  const removedIds = new Set((removed || []).map((id) => String(id?._id || id)));
  const categoryIds = [
    ...(subjectDefaults || []).map((category) => String(category.categoryId?._id || category.categoryId)),
    ...(normalized || []).map((category) => String(category.categoryId)),
  ];
  const categories = await Category.find({ _id: { $in: categoryIds }, isActive: true }).select('name').lean();
  const namesById = new Map(categories.map((category) => [String(category._id), category.name]));
  const effectiveById = new Map();

  (subjectDefaults || []).forEach((category) => {
    if (!category.categoryId) return;
    const id = String(category.categoryId?._id || category.categoryId);
    if (removedIds.has(id)) return;
    const name = category.categoryId?.name || namesById.get(id);
    if (!name) return;
    effectiveById.set(id, {
      categoryId: category.categoryId?._id || category.categoryId,
      name,
      maxMarks: category.maxMarks,
      order: category.order,
    });
  });

  (normalized || []).forEach((category) => {
    const id = String(category.categoryId);
    const name = namesById.get(id);
    if (!name) return;
    effectiveById.set(id, {
      categoryId: category.categoryId,
      name,
      maxMarks: category.maxMarks,
      order: category.order,
    });
  });

  const missingOverride = (normalized || []).some((category) => !namesById.has(String(category.categoryId)));
  if (missingOverride) {
    throw new ApiError('One or more categories not found', 404);
  }
  return [...effectiveById.values()].sort((a, b) => a.order - b.order);
};

// Overlap check - One Assignment per Allocation + Semester + Calendar Month + Year
const checkMonthOverlap = async (allocationId, semester, calendarMonth, academicYear, excludeId = null) => {
  const query = { allocationId, semester, calendarMonth, academicYear, isActive: true };
  if (excludeId) query._id = { $ne: excludeId };
  const existing = await SubjectAssignment.findOne(query).lean();
  if (existing) throw new ApiError('An Assignment already exists for this Semester, Calendar Month and Year in this Allocation', 409);
};

const isShareExpired = (assignment) => {
  if (!assignment.sharedToTeacherId) return false;
  if (!assignment.sharedUntil) return false;
  return new Date(assignment.sharedUntil) < new Date();
};

const formatAssignment = (assignment) => {
  if (!assignment) return null;
  const {
    allocationId,
    mainTeacherId,
    sharedToTeacherId,
    sharedBy,
    effectiveCategoriesSnapshot,
    __v,
    ...rest
  } = assignment;

  if (!Array.isArray(effectiveCategoriesSnapshot)) {
    throw new ApiError('Assignment category snapshot is missing', 500);
  }

  // Slim subject - only id and name, defaultCategories are not sent to frontend
  // Frontend should use effectiveCategories for display and editing
  const rawSubject = allocationId?.subjectId;
  const subject = rawSubject ? { _id: rawSubject._id, name: rawSubject.name } : null;
  const effectiveCategories = effectiveCategoriesSnapshot
    .map((category) => ({
      categoryId: category.categoryId?._id || category.categoryId,
      name: category.name,
      maxMarks: category.maxMarks,
      order: category.order,
    }))
    .filter((category) => category.categoryId && category.name)
    .sort((a, b) => a.order - b.order);

  return {
    ...rest,
    monthLabel: getMonthLabel(assignment.calendarMonth),
    allocation: allocationId
      ? { _id: allocationId._id, subject, class: allocationId.classId, sections: allocationId.sectionIds, semesters: allocationId.semesters }
      : null,
    subject,
    mainTeacher: formatTeacher(mainTeacherId),
    sharedToTeacher: formatTeacher(sharedToTeacherId),
    sharedBy,
    effectiveCategories,
  };
};

const populateAssignment = (query) =>
  query
    .populate({
      path: 'allocationId',
      select: 'subjectId classId sectionIds semesters mainTeacherId',
      populate: [
        {
          path: 'subjectId',
          select: 'name',
        },
        { path: 'classId', select: 'name' },
        { path: 'sectionIds', select: 'name' },
      ],
    })
    .populate({
      path: 'categoriesOverride.categoryId',
      select: 'name',
      match: { isActive: true },
    })
    .populate({
      path: 'removedCategoryIds',
      select: 'name',
      match: { isActive: true },
    })
    // Assignments keep a snapshot of their teacher - a soft-deleted teacher must still show (withDeleted)
    .populate({
      path: 'mainTeacherId',
      populate: { path: 'userId', select: 'name email phone role avatar isActive', options: { withDeleted: true } },
    })
    .populate({
      path: 'sharedToTeacherId',
      populate: { path: 'userId', select: 'name email phone role avatar isActive', options: { withDeleted: true } },
    })
    .populate({ path: 'sharedBy', select: 'name email phone role', options: { withDeleted: true } });

const getFormattedAssignmentById = async (id) => {
  const assignment = await populateAssignment(SubjectAssignment.findOne({ _id: id, isActive: true })).lean();
  return formatAssignment(assignment);
};

module.exports = {
  MONTH_LABELS,
  getMonthLabel,
  validateAndNormalizeCategoriesOverride,
  getEffectiveCategoryCount,
  buildEffectiveCategoriesSnapshot,
  checkMonthOverlap,
  isShareExpired,
  formatAssignment,
  populateAssignment,
  getFormattedAssignmentById,
};
