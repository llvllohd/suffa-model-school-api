const sanitizeUser = (user) => {
  if (!user) return null;
  const u = user.toObject ? user.toObject() : user;
  return {
    _id: u._id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    avatar: u.avatar?.url || null,
    isActive: u.isActive,
  };
};

const toRef = (val) => {
  if (!val) return null;
  // Populated doc - Keep _id, same as formatTeacher / formatStudent
  if (typeof val === 'object') return { _id: val._id, name: val.name };
  // Plain ObjectId - Name not available
  return { _id: val, name: null };
};

// List of populated refs - used for lesson classes and sections
// Empty array is meaningful for lesson scope, it means all
const toRefList = (vals) => (vals || []).map((val) => toRef(val)).filter(Boolean);

// Plain id list from populated docs or ObjectIds
// Frontend edit form needs ids, display screen needs names above
const toIdList = (vals) =>
  (vals || []).map((val) => (typeof val === 'object' ? val._id : val)).filter(Boolean);

const sanitizeProfile = (profile) => {
  if (!profile) return null;
  const p = profile.toObject ? profile.toObject() : { ...profile };
  // Drop profile _id / timestamps - User _id is the main id in merged response
  // Drop userId / classId / sectionId - They are replaced by class / section below
  const { _id, __v, userId, classId, sectionId, createdAt, updatedAt, ...rest } = p;

  // Profile id (Teacher._id / Student._id) - Clients need it for calls like
  // /progress-reports?studentId= and /teacher-attendance/summary?teacherId=
  const out = { profileId: _id };
  // Only include fields with value - Skips null / undefined
  // rollNumber, admissionNumber, guardianName, guardianPhone, qualification etc. come from here
  for (const [key, value] of Object.entries(rest)) {
    if (value !== null && value !== undefined) out[key] = value;
  }

  // Flatten attendance assignments and include class/section names
  if (Array.isArray(rest.attendanceAssignments)) {
    out.attendanceAssignments = rest.attendanceAssignments.map((assignment) => ({
      classId: assignment.classId?._id || assignment.classId || null,
      className: assignment.classId?.name || null,
      sectionId: assignment.sectionId?._id || assignment.sectionId || null,
      sectionName: assignment.sectionId?.name || null,
      isClassTeacher: !!assignment.isClassTeacher,
    }));
  }

  if (classId !== undefined) out.class = toRef(classId);
  if (sectionId !== undefined) out.section = toRef(sectionId);
  return out;
};

const mergeUserProfile = (user, profile) => {
  return {
    ...sanitizeUser(user),
    ...sanitizeProfile(profile),
  };
};

const toOptionalFields = (source, fields) => {
  const out = {};
  for (const field of fields) {
    if (source[field] !== null && source[field] !== undefined) out[field] = source[field];
  }
  return out;
};

// Populated ref with extra fields - subject in lesson needs displayName / code
const toRefWith = (val, fields) => {
  if (!val) return null;
  if (typeof val === 'object') {
    return { _id: val._id, name: val.name, ...toOptionalFields(val, fields) };
  }
  return { _id: val, name: null };
};

// Category rows shared by Subject defaults and Lesson categories.
// Name and type come from populate, they are not stored on the row.
// timeGuide only exists on Lesson rows, so it is added only when present.
const formatCategoryRows = (rows) =>
  (rows || [])
    .filter((item) => item.categoryId && item.categoryId.name)
    .map((item) => ({
      categoryId: item.categoryId._id,
      name: item.categoryId.name,
      ...toOptionalFields(item.categoryId, ['fullForm']),
      type: item.categoryId.type,
      maxMarks: item.maxMarks,
      order: item.order,
      ...(item.timeGuide !== undefined ? { timeGuide: item.timeGuide || [] } : {}),
    }))
    .sort((a, b) => a.order - b.order);

const sanitizeMasterRecord = (record, resource) => {
  if (!record) return null;
  const r = record.toObject ? record.toObject() : { ...record };

  if (resource === 'subject') {
    return {
      _id: r._id,
      name: r.name,
      ...toOptionalFields(r, ['displayName', 'code']),
      isActive: r.isActive,
      defaultCategories: formatCategoryRows(r.defaultCategories),
    };
  }

  if (resource === 'category') {
    return {
      _id: r._id,
      name: r.name,
      ...toOptionalFields(r, ['fullForm', 'type']),
      isActive: r.isActive,
    };
  }

  if (resource === 'class') {
    return {
      _id: r._id,
      name: r.name,
      ...toOptionalFields(r, ['description', 'sectionCount']),
      isActive: r.isActive,
    };
  }

  if (resource === 'section') {
    return {
      _id: r._id,
      name: r.name,
      // One class per section - singular name, object inside
      class: toRef(r.classId),
      ...toOptionalFields(r, ['studentCount']),
      isActive: r.isActive,
    };
  }

  if (resource === 'lesson') {
    return {
      _id: r._id,
      // One subject per lesson - singular name, object inside
      subject: toRefWith(r.subjectId, ['displayName', 'code']),
      name: r.name,
      shortName: r.shortName,
      order: r.order,
      semester: r.semester,
      calendarMonth: r.calendarMonth,
      academicYear: r.academicYear,
      // Lesson scope for display - names with ids
      // Empty classes array means all classes
      // Empty sections array means all sections
      classes: toRefList(r.classIds),
      sections: toRefList(r.sectionIds),
      // Lesson scope for edit form - plain ids only
      // Same empty array meaning as above
      classIds: toIdList(r.classIds),
      sectionIds: toIdList(r.sectionIds),
      categories: formatCategoryRows(r.categories),
      totalMax: r.totalMax,
      isActive: r.isActive,
    };
  }

  return null;
};

module.exports = {
  sanitizeUser,
  sanitizeProfile,
  mergeUserProfile,
  sanitizeMasterRecord,
};
