// Generic pagination helper
// Works for any model - Allocation, Assignment, Marks, etc.
// Supports populate as object, array, or function
// Supports join: sort by a field on a joined collection (e.g. Teachers by User.isActive)
//   join: { from, localField, foreignField, as, sort, select }
//   - from: collection to join, e.g. 'users'
//   - localField / foreignField: e.g. 'userId' / '_id'
//   - as: field to put the joined doc in, e.g. 'userId'
//   - sort: sort on the joined doc, e.g. { 'userId.isActive': -1, 'userId.name': 1 }
//   - select: fields to keep from the joined doc, e.g. 'name email phone role avatar isActive'
// Without join, behaves exactly as before (find + sort + populate).

const paginate = async (model, filter = {}, options = {}) => {
  const { page, limit, sort, populate, select, join } = options;

  // Safe page / limit - Prevents NaN, negative, huge limit attacks
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 10), 100);
  const skip = (safePage - 1) * safeLimit;

  // --- Joined sort (e.g. sort Teachers by User.isActive) ---
  // find().sort() cannot see populated fields, so we use aggregation:
  // $match -> $lookup -> $sort (joined field) -> $skip -> $limit
  if (join) {
    const projectJoined = {};
    if (join.select) {
      join.select.split(' ').forEach((field) => {
        if (field) projectJoined[field] = 1;
      });
    }

    const basePipeline = [
      { $match: filter },
      {
        $lookup: {
          from: join.from,
          as: join.as,
          // MongoDB forbids localField/foreignField + pipeline together,
          // so when select is set we use let + $expr instead.
          ...(join.select
            ? {
                let: { localId: `$${join.localField}` },
                pipeline: [
                  { $match: { $expr: { $eq: ['$_id', '$$localId'] } } },
                  { $project: { _id: 1, ...projectJoined } },
                ],
              }
            : {
                localField: join.localField,
                foreignField: join.foreignField,
              }),
        },
      },
      { $unwind: { path: `$${join.as}`, preserveNullAndEmptyArrays: true } },
    ];

    // Single round trip - data + count in parallel (same as the plain path)
    const [data, countResult] = await Promise.all([
      model.aggregate([
        ...basePipeline,
        // Only join.sort + explicit sort - no implicit createdAt default leaking in.
        { $sort: { ...join.sort, ...(sort || {}) } },
        { $skip: skip },
        { $limit: safeLimit },
      ]),
      model.aggregate([...basePipeline, { $count: 'total' }]),
    ]);

    const total = countResult[0]?.total || 0;
    const pages = Math.ceil(total / safeLimit) || 0;

    return {
      data,
      total,
      page: safePage,
      pages,
      limit: safeLimit,
      hasNextPage: safePage < pages,
      hasPrevPage: safePage > 1,
    };
  }

  // --- Plain sort (existing behaviour, untouched) ---
  const query = model
    .find(filter)
    .sort(sort || { createdAt: -1 })
    .skip(skip)
    .limit(safeLimit);

  // Select - e.g. 'name email' - Optional
  if (select) query.select(select);

  // Populate - Supports 3 forms:
  // 1. Object: { path: 'subjectId', select: 'name' }
  // 2. Array: [{ path: 'subjectId' }, { path: 'classId' }]
  // 3. Function: (query) => query.populate(...).populate(...)
  // Function form is useful when you already have a populate helper like populateAllocation()
  if (populate) {
    if (typeof populate === 'function') {
      populate(query);
    } else if (Array.isArray(populate)) {
      populate.forEach((p) => query.populate(p));
    } else {
      query.populate(populate);
    }
  }

  // Single round trip - data + count in parallel
  const [data, total] = await Promise.all([query.lean(), model.countDocuments(filter)]);

  const pages = Math.ceil(total / safeLimit) || 0;

  return {
    data,
    total,
    page: safePage,
    pages,
    limit: safeLimit,
    hasNextPage: safePage < pages,
    hasPrevPage: safePage > 1,
  };
};

module.exports = paginate;
