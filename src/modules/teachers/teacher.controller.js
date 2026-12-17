const mongoose = require('mongoose');
const Teacher = require('./teacher.model');
const User = require('../users/user.model');
const Class = require('../classes/class.model');
const Section = require('../sections/section.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { userStatusMatch } = require('@/utils/userStatus');
const { buildTextSearch } = require('@/utils/search');
const paginate = require('@/utils/paginate');
const { formatTeacher } = require('./teacher.helper');
const { generatePassword } = require('@/utils/generatePassword');

const USER_FIELDS = 'name email phone role avatar isActive';

// Attendance class/section names stay visible even if the class/section was later soft-deleted (withDeleted)
const loadTeacher = (id) =>
  Teacher.findById(id)
    .populate('userId', USER_FIELDS)
    .populate({ path: 'attendanceAssignments.classId', select: 'name', options: { withDeleted: true } })
    .populate({ path: 'attendanceAssignments.sectionId', select: 'name', options: { withDeleted: true } })
    .lean();

// Every class/section must exist, be active, and the section must belong to the class
async function assertValidAttendanceAssignments(assignments) {
  if (!assignments.length) return;
  const classIds = [...new Set(assignments.map((a) => a.classId))];
  const sectionIds = [...new Set(assignments.map((a) => a.sectionId))];
  const [classes, sections] = await Promise.all([
    Class.find({ _id: { $in: classIds }, isActive: true }).select('_id').lean(),
    Section.find({ _id: { $in: sectionIds }, isActive: true }).select('_id classId').lean(),
  ]);
  const classSet = new Set(classes.map((c) => String(c._id)));
  const sectionMap = new Map(sections.map((s) => [String(s._id), String(s.classId)]));
  for (const a of assignments) {
    if (!classSet.has(a.classId)) throw new ApiError('Class not found or inactive', 404);
    if (!sectionMap.has(a.sectionId)) throw new ApiError('Section not found or inactive', 404);
    if (sectionMap.get(a.sectionId) !== a.classId) throw new ApiError('Section does not belong to the selected class', 400);
  }
}

// Global counts for the stat cards — NOT affected by search / status / page.
// Uses the soft-delete scope, so deleted teachers are excluded.
async function getTeacherCounts() {
  const teacherUserIds = await Teacher.distinct('userId');
  if (!teacherUserIds.length) return { total: 0, active: 0, inactive: 0 };
  const [total, active] = await Promise.all([
    User.countDocuments({ _id: { $in: teacherUserIds } }),
    User.countDocuments({ _id: { $in: teacherUserIds }, isActive: true }),
  ]);
  return { total, active, inactive: total - active };
}

exports.getTeachers = async (req, res, next) => {
  const statusMatch = userStatusMatch(req.user.role, req.query.status);
  const searchFilter = buildTextSearch(['name', 'email', 'phone'], req.query.search);

  let userIds = null;

  if (searchFilter) {
    const matchedUsers = await User.find({ ...statusMatch, $or: searchFilter.or })
      .select('_id')
      .lean();

    const matchedByQualification = await Teacher.find({ qualification: searchFilter.regex })
      .select('userId')
      .lean();

    const idMap = new Map();
    for (const u of matchedUsers) idMap.set(String(u._id), u._id);
    for (const t of matchedByQualification) {
      if (t.userId) idMap.set(String(t.userId), t.userId);
    }
    userIds = [...idMap.values()];

    if (!userIds.length) {
      const counts = await getTeacherCounts();
      return ApiResponse.send(
        res,
        200,
        {
          teachers: [],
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
        'Teachers fetched successfully',
      );
    }
  }

  const eligibleUsers = await User.find({
    ...statusMatch,
    ...(userIds ? { _id: { $in: userIds } } : {}),
  })
    .select('_id')
    .lean();

  const filter = { userId: { $in: eligibleUsers.map((user) => user._id) } };

  const [{ data, total, page, pages, limit, hasNextPage, hasPrevPage }, counts] = await Promise.all(
    [
      paginate(Teacher, filter, {
        page: req.query.page,
        limit: req.query.limit,
        join: {
          from: 'users',
          localField: 'userId',
          foreignField: '_id',
          as: 'userId',
          select: USER_FIELDS,
          sort: { 'userId.isActive': -1, 'userId.name': 1 },
        },
      }),
      getTeacherCounts(),
    ],
  );

  return ApiResponse.send(
    res,
    200,
    {
      teachers: data.map(formatTeacher),
      pagination: { total, page, pages, limit, hasNextPage, hasPrevPage },
      counts,
    },
    'Teachers fetched successfully',
  );
};

exports.getTeacherById = async (req, res, next) => {
  const teacher = await loadTeacher(req.params.id);
  if (!teacher || !teacher.userId) return next(new ApiError('Teacher not found', 404));
  if (teacher.userId.isActive === false && req.user.role !== 'admin')
    return next(new ApiError('Teacher not found', 404));
  if (req.user.role === 'teacher' && String(teacher.userId._id) !== String(req.user.id)) {
    return next(new ApiError('Not authorized to view this profile', 403));
  }
  return ApiResponse.send(
    res,
    200,
    { teacher: formatTeacher(teacher) },
    'Teacher fetched successfully',
  );
};

exports.updateTeacher = async (req, res, next) => {
  const { name, qualification, dateOfBirth, gender, address, attendanceAssignments } = req.body;
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));
  const user = await User.findById(teacher.userId).lean();
  if (!user) return next(new ApiError('Teacher not found', 404));
  if (attendanceAssignments !== undefined) await assertValidAttendanceAssignments(attendanceAssignments);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (qualification !== undefined) teacher.qualification = qualification;
      if (dateOfBirth !== undefined) teacher.dateOfBirth = dateOfBirth;
      if (gender !== undefined) teacher.gender = gender;
      if (address !== undefined) teacher.address = address;
      if (attendanceAssignments !== undefined) teacher.attendanceAssignments = attendanceAssignments;
      await teacher.save({ session });
      if (name !== undefined) {
        await User.findByIdAndUpdate(teacher.userId, { name }, { runValidators: true, session });
      }
    });
  } finally {
    await session.endSession();
  }
  const updated = await loadTeacher(teacher._id);
  return ApiResponse.send(
    res,
    200,
    { teacher: formatTeacher(updated) },
    'Teacher updated successfully',
  );
};

// GET /api/v1/teachers/me/attendance-classes - Teacher: class-sections they may take attendance for
exports.getMyAttendanceClasses = async (req, res, next) => {
  const teacher = await Teacher.findOne({ userId: req.user.id })
    .populate({ path: 'attendanceAssignments.classId', select: 'name isActive' })
    .populate({ path: 'attendanceAssignments.sectionId', select: 'name isActive' })
    .lean();
  if (!teacher) return next(new ApiError('Teacher profile not found', 404));

  // Soft-deleted classes/sections populate as null (default scope); inactive ones are skipped too
  const classes = (teacher.attendanceAssignments || [])
    .filter((a) => a.classId?.isActive && a.sectionId?.isActive)
    .map((a) => ({
      classId: a.classId._id,
      className: a.classId.name,
      sectionId: a.sectionId._id,
      sectionName: a.sectionId.name,
      isClassTeacher: !!a.isClassTeacher,
    }))
    .sort(
      (x, y) =>
        x.className.localeCompare(y.className, undefined, { numeric: true }) ||
        x.sectionName.localeCompare(y.sectionName),
    );

  return ApiResponse.send(res, 200, { classes }, 'Attendance classes fetched successfully');
};

exports.updateTeacherStatus = async (req, res, next) => {
  const { isActive } = req.body;
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));
  const user = await User.findById(teacher.userId);
  if (!user) return next(new ApiError('Teacher not found', 404));
  if (user.isActive !== isActive) {
    user.isActive = isActive;
    if (!isActive) user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
    await user.save();
  }
  const updated = await loadTeacher(teacher._id);
  return ApiResponse.send(
    res,
    200,
    { teacher: formatTeacher(updated) },
    isActive ? 'Teacher activated successfully' : 'Teacher deactivated successfully',
  );
};

exports.resetTeacherPassword = async (req, res, next) => {
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));
  const user = await User.findById(teacher.userId);
  if (!user) return next(new ApiError('Teacher not found', 404));
  const tempPassword = generatePassword(user.name);
  user.password = tempPassword;
  user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
  user.loginAttempts = 0;
  user.lockUntil = undefined;
  await user.save();
  const updated = await loadTeacher(teacher._id);
  return ApiResponse.send(
    res,
    200,
    {
      teacher: formatTeacher(updated),
      tempPassword,
      name: user.name,
      phone: user.phone,
    },
    'Password reset successfully. Share the temporary password with the teacher.',
  );
};

exports.deleteTeacher = async (req, res, next) => {
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));
  const user = await User.findById(teacher.userId);
  if (!user) return next(new ApiError('Teacher not found', 404));
  user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
  await user.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Teacher deleted successfully');
};

exports.restoreTeacher = async (req, res, next) => {
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));
  const user = await User.findById(teacher.userId).setOptions({ withDeleted: true });
  if (!user) return next(new ApiError('Teacher not found', 404));
  if (!user.isDeleted) return next(new ApiError('Teacher is not deleted', 400));
  const clash = await User.findOne({
    _id: { $ne: user._id },
    $or: [{ email: user.email }, { phone: user.phone }],
  })
    .select('email phone')
    .lean();
  if (clash) {
    const field = clash.email === user.email ? 'Email' : 'Phone';
    return next(
      new ApiError(`${field} is now used by another user - cannot restore this teacher`, 409),
    );
  }
  await user.restore();
  const restored = await loadTeacher(teacher._id);
  return ApiResponse.send(
    res,
    200,
    { teacher: formatTeacher(restored) },
    'Teacher restored successfully. Reactivate the account to allow login',
  );
};
