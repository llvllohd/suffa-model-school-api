const Section = require('./section.model');
const Student = require('../students/student.model');

// Fetch a Section by Section._id, but only if it is active.
// Returns the section doc or null (never throws for inactive / missing).
const getActiveSectionById = async (sectionId) => {
  const section = await Section.findOne({ _id: sectionId, isActive: true }).lean();
  if (!section) return null;
  return section;
};

// Batch student counts for a list of sections — 1 query for all sections.
// Internal only, used by attachStudentCounts().
const getStudentCountsBySectionIds = async (sectionIds) => {
  if (!sectionIds || sectionIds.length === 0) return new Map();
  const counts = await Student.aggregate([
    { $match: { sectionId: { $in: sectionIds } } },
    { $group: { _id: '$sectionId', studentCount: { $sum: 1 } } },
  ]);
  return new Map(counts.map((c) => [String(c._id), c.studentCount]));
};

// Attach studentCount to an array of lean section docs, in-place.
const attachStudentCounts = async (sections) => {
  if (!sections || sections.length === 0) return sections;
  const sectionIds = sections.map((s) => s._id);
  const countMap = await getStudentCountsBySectionIds(sectionIds);
  for (const s of sections) {
    s.studentCount = countMap.get(String(s._id)) ?? 0;
  }
  return sections;
};

module.exports = {
  getActiveSectionById,
  attachStudentCounts,
};
