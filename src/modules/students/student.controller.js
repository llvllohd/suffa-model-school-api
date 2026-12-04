const mongoose = require('mongoose');
const Student = require('./student.model');
const User = require('../users/user.model');
const Section = require('../sections/section.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { userStatusMatch } = require('@/utils/userStatus');
const { buildTextSearch, escapeRegex } = require('@/utils/search');
const paginate = require('@/utils/paginate');
const { formatStudent } = require('./student.helper');
const { generatePassword } = require('@/utils/generatePassword');

const USER_FIELDS = 'name phone role avatar isActive';

// Student with its (non-deleted) User, Class and Section. Deleted users are hidden by the softDelete
// default scope, so `userId` comes back null for a deleted student.
const loadStudent = (id) =>
  Student.findById(id)
    .populate('userId', USER_FIELDS)
    .populate('classId', 'name')
    .populate('sectionId', 'name')
    .lean();

// Global counts for the stat cards — NOT affected by search / status / page.
// Respects classId / sectionId if passed, so cards match a class-filtered list.
// Uses the soft-delete scope, so deleted students are excluded.
async function getStudentCounts(classId, sectionId) {
  const studentFilter = {};
  if (classId) studentFilter.classId = classId;
  if (sectionId) studentFilter.sectionId = sectionId;
  const studentUserIds = await Student.distinct('userId', studentFilter);
  if (!studentUserIds.length) return { total: 0, active: 0, inactive: 0 };
  const [total, active] = await Promise.all([
    User.countDocuments({ _id: { $in: studentUserIds } }),
    User.countDocuments({ _id: { $in: studentUserIds }, isActive: true }),
  ]);
  return { total, active, inactive: total - active };
}

// GET /api/v1/students - Admin (active + inactive, ?status= filter), Teacher (active only)
// ?classId= & ?sectionId= & ?search= filter. Soft-deleted students are never listed.
exports.getStudents = async (req, res, next) => {
  const statusMatch = userStatusMatch(req.user.role, req.query.status);
  const searchFilter = buildTextSearch(['name', 'email', 'phone'], req.query.search);

  const baseFilter = {};
  if (req.query.classId) baseFilter.classId = req.query.classId;
  if (req.query.sectionId) baseFilter.sectionId = req.query.sectionId;

  let userIds = null;

  if (searchFilter) {
    const matchedUsers = await User.find({ ...statusMatch, $or: searchFilter.or })
      .select('_id')
      .lean();

    // Student-only fields: guardian, admission number, roll number.
    // Roll is numeric — only match it when the whole query is a number.
    const studentOr = [
      { guardianName: searchFilter.regex },
      { admissionNumber: searchFilter.regex },
    ];
    if (searchFilter.phoneDigits) {
      studentOr.push({ guardianPhone: new RegExp(escapeRegex(searchFilter.phoneDigits), 'i') });
    }
    const trimmed = (req.query.search || '').trim();
    if (/^\d+$/.test(trimmed)) {
      studentOr.push({ rollNumber: Number(trimmed) });
    }
    // Scoped to the same class / section filter as the list — not a full collection scan.
    const matchedStudents = await Student.find({ ...baseFilter, $or: studentOr })
      .select('userId')
      .lean();

    const idMap = new Map();
    for (const u of matchedUsers) idMap.set(String(u._id), u._id);
    for (const s of matchedStudents) {
      if (s.userId) idMap.set(String(s.userId), s.userId);
    }
    userIds = [...idMap.values()];

    if (!userIds.length) {
      const counts = await getStudentCounts(req.query.classId, req.query.sectionId);
      return ApiResponse.send(
        res,
        200,
        {
          students: [],
          pagination: {
            total: 0,
            page: Number(req.query.page) || 1,
            pages: 0,
            limit: Number(req.query.limit) || 10,
            hasNextPage: false,
            hasPrevPage: false,
          },
          counts,
        },
        'Students fetched successfully',
      );
    }
  }

  const eligibleUsers = await User.find({
    ...statusMatch,
    ...(userIds ? { _id: { $in: userIds } } : {}),
  })
    .select('_id')
    .lean();

  const filter = {
    ...baseFilter,
    userId: { $in: eligibleUsers.map((user) => user._id) },
  };

  const [{ data, total, page, pages, limit, hasNextPage, hasPrevPage }, counts] = await Promise.all(
    [
      paginate(Student, filter, {
        page: req.query.page,
        limit: req.query.limit,
        sort: { classId: 1, sectionId: 1, rollNumber: 1 },
        populate: (query) =>
          query
            .populate({ path: 'userId', select: USER_FIELDS })
            .populate('classId', 'name')
            .populate('sectionId', 'name'),
      }),
      getStudentCounts(req.query.classId, req.query.sectionId),
    ],
  );

  return ApiResponse.send(
    res,
    200,
    {
      students: data.map(formatStudent),
      pagination: { total, page, pages, limit, hasNextPage, hasPrevPage },
      counts,
    },
    'Students fetched successfully',
  );
};

// GET /api/v1/students/:id - Admin (active or inactive), Teacher, Student (Own only)
exports.getStudentById = async (req, res, next) => {
  const student = await loadStudent(req.params.id);
  if (!student || !student.userId) return next(new ApiError('Student not found', 404));
  // Inactive students are only visible to admin.
  if (student.userId.isActive === false && req.user.role !== 'admin')
    return next(new ApiError('Student not found', 404));

  if (req.user.role === 'student' && String(student.userId._id) !== String(req.user.id)) {
    return next(new ApiError('Not authorized to view this profile', 403));
  }
  return ApiResponse.send(
    res,
    200,
    { student: formatStudent(student) },
    'Student fetched successfully',
  );
};

// PATCH /api/v1/students/:id - Admin Only - Class / Section change = Promotion like
exports.updateStudent = async (req, res, next) => {
  const {
    name,
    classId,
    sectionId,
    rollNumber,
    admissionNumber,
    dateOfBirth,
    gender,
    address,
    guardianName,
    guardianPhone,
  } = req.body;
  const student = await Student.findById(req.params.id);
  if (!student) return next(new ApiError('Student not found', 404));

  // Default scope hides deleted users -> null. Inactive students can still be edited by admin.
  const user = await User.findById(student.userId).lean();
  if (!user) return next(new ApiError('Student not found', 404));

  const finalClassId = classId ?? student.classId;
  const finalSectionId = sectionId ?? student.sectionId;
  const finalRoll = rollNumber ?? student.rollNumber;

  // If Class / Section / Roll changed then validate
  if (classId !== undefined || sectionId !== undefined || rollNumber !== undefined) {
    const section = await Section.findOne({
      _id: finalSectionId,
      classId: finalClassId,
      isActive: true,
    }).lean();
    if (!section)
      return next(new ApiError('Section not found or does not belong to this Class', 404));

    const existingRoll = await Student.findOne({
      classId: finalClassId,
      sectionId: finalSectionId,
      rollNumber: finalRoll,
      _id: { $ne: student._id },
    }).lean();
    if (existingRoll) {
      // Deleted user -> null (number can be reused). Inactive user still holds the number.
      const rollUser = await User.findById(existingRoll.userId).lean();
      if (rollUser) return next(new ApiError('Roll Number already exists in this Section', 409));
    }
  }

  // Admission Number duplicate check - Deleted user ones can be reused
  if (admissionNumber !== undefined) {
    const existingAdm = await Student.findOne({
      admissionNumber,
      _id: { $ne: student._id },
    }).lean();
    if (existingAdm) {
      const admUser = await User.findById(existingAdm.userId).lean();
      if (admUser) return next(new ApiError('Admission Number already exists', 409));
    }
  }

  // Transaction - Student + User must both succeed or both fail
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    if (classId !== undefined) student.classId = classId;
    if (sectionId !== undefined) student.sectionId = sectionId;
    if (rollNumber !== undefined) student.rollNumber = rollNumber;
    if (admissionNumber !== undefined) student.admissionNumber = admissionNumber;
    if (dateOfBirth !== undefined) student.dateOfBirth = dateOfBirth;
    if (gender !== undefined) student.gender = gender;
    if (address !== undefined) student.address = address;
    if (guardianName !== undefined) student.guardianName = guardianName;
    if (guardianPhone !== undefined) student.guardianPhone = guardianPhone;
    await student.save({ session });

    // Name lives in User collection, not in Student profile
    if (name !== undefined) {
      await User.findByIdAndUpdate(student.userId, { name }, { runValidators: true, session });
    }

    await session.commitTransaction();
  } catch (err) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    return next(err);
  } finally {
    session.endSession();
  }

  const updated = await loadStudent(student._id);
  return ApiResponse.send(
    res,
    200,
    { student: formatStudent(updated) },
    'Student updated successfully',
  );
};

// PATCH /api/v1/students/:id/status - Admin Only - Deactivate / reactivate (reversible, NOT a delete)
exports.updateStudentStatus = async (req, res, next) => {
  const { isActive } = req.body;

  const student = await Student.findById(req.params.id);
  if (!student) return next(new ApiError('Student not found', 404));

  const user = await User.findById(student.userId);
  if (!user) return next(new ApiError('Student not found', 404));

  if (user.isActive !== isActive) {
    user.isActive = isActive;
    // Deactivation logs the student / parent out everywhere (refresh tokens become invalid).
    if (!isActive) user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
    await user.save();
  }

  const updated = await loadStudent(student._id);
  return ApiResponse.send(
    res,
    200,
    { student: formatStudent(updated) },
    isActive ? 'Student activated successfully' : 'Student deactivated successfully',
  );
};

// POST /api/v1/students/:id/reset-password - Admin Only - Generate temp password, log out everywhere
exports.resetStudentPassword = async (req, res, next) => {
  const student = await Student.findById(req.params.id);
  if (!student) return next(new ApiError('Student not found', 404));
  const user = await User.findById(student.userId);
  if (!user) return next(new ApiError('Student not found', 404));
  const tempPassword = generatePassword(user.name);
  user.password = tempPassword;
  user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
  user.loginAttempts = 0;
  user.lockUntil = undefined;
  await user.save();
  const updated = await loadStudent(student._id);
  return ApiResponse.send(
    res,
    200,
    {
      student: formatStudent(updated),
      tempPassword,
      name: user.name,
      phone: user.phone,
    },
    'Password reset successfully. Share the temporary password with the student.',
  );
};

// DELETE /api/v1/students/:id - Soft Delete - Admin Only (works for active and inactive students)
exports.deleteStudent = async (req, res, next) => {
  const student = await Student.findById(req.params.id);
  if (!student) return next(new ApiError('Student not found', 404));
  const user = await User.findById(student.userId);
  if (!user) return next(new ApiError('Student not found', 404));

  // Soft delete the User only (isDeleted + deletedAt + deletedBy, isActive=false); keep the Student row for history.
  // Bump refreshTokenVersion in the same save so existing sessions stop working.
  user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
  await user.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Student deleted successfully');
};

// POST /api/v1/students/:id/restore - Admin Only - Bring back a soft-deleted student (stays inactive until reactivated)
exports.restoreStudent = async (req, res, next) => {
  const student = await Student.findById(req.params.id);
  if (!student) return next(new ApiError('Student not found', 404));

  const user = await User.findById(student.userId).setOptions({ withDeleted: true });
  if (!user) return next(new ApiError('Student not found', 404));
  if (!user.isDeleted) return next(new ApiError('Student is not deleted', 400));

  // While deleted, the email / phone, roll number or admission number may have been given to someone else.
  const clash = await User.findOne({
    _id: { $ne: user._id },
    $or: [{ email: user.email }, { phone: user.phone }],
  })
    .select('email phone')
    .lean();
  if (clash) {
    const field = clash.email === user.email ? 'Email' : 'Phone';
    return next(
      new ApiError(`${field} is now used by another user - cannot restore this student`, 409),
    );
  }

  const sameRoll = await Student.find({
    _id: { $ne: student._id },
    classId: student.classId,
    sectionId: student.sectionId,
    rollNumber: student.rollNumber,
  })
    .select('userId')
    .lean();
  if (sameRoll.length && (await User.exists({ _id: { $in: sameRoll.map((s) => s.userId) } }))) {
    return next(
      new ApiError('Roll Number is now used in this Section - cannot restore this student', 409),
    );
  }

  if (student.admissionNumber) {
    const sameAdm = await Student.find({
      _id: { $ne: student._id },
      admissionNumber: student.admissionNumber,
    })
      .select('userId')
      .lean();
    if (sameAdm.length && (await User.exists({ _id: { $in: sameAdm.map((s) => s.userId) } }))) {
      return next(new ApiError('Admission Number is now used - cannot restore this student', 409));
    }
  }

  await user.restore();

  const restored = await loadStudent(student._id);
  return ApiResponse.send(
    res,
    200,
    { student: formatStudent(restored) },
    'Student restored successfully. Reactivate the account to allow login',
  );
};
