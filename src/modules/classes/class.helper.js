const ClassModel = require('./class.model');
const Section = require('../sections/section.model');

// Fetch a Class by Class._id, but only if it is active.
// Returns the class doc or null (never throws for inactive / missing).
const getActiveClassById = async (classId) => {
  const classDoc = await ClassModel.findOne({ _id: classId, isActive: true }).lean();
  if (!classDoc) return null;
  return classDoc;
};

// Batch section counts for a list of classes — 1 query for all classes.
// Internal only, used by attachSectionCounts().
const getSectionCountsByClassIds = async (classIds) => {
  if (!classIds || classIds.length === 0) return new Map();
  const counts = await Section.aggregate([
    { $match: { classId: { $in: classIds }, isActive: true } },
    { $group: { _id: '$classId', sectionCount: { $sum: 1 } } },
  ]);
  return new Map(counts.map((c) => [String(c._id), c.sectionCount]));
};

// Attach sectionCount to an array of lean class docs, in-place.
const attachSectionCounts = async (classes) => {
  if (!classes || classes.length === 0) return classes;
  const classIds = classes.map((c) => c._id);
  const countMap = await getSectionCountsByClassIds(classIds);
  for (const c of classes) {
    c.sectionCount = countMap.get(String(c._id)) ?? 0;
  }
  return classes;
};

module.exports = {
  getActiveClassById,
  attachSectionCounts,
};
