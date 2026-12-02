const mongoose = require('mongoose');
const Teacher = require('./teacher.model');
const User = require('../users/user.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { userStatusMatch } = require('@/utils/userStatus');
const paginate = require('@/utils/paginate');
const { formatTeacher } = require('./teacher.helper');

const USER_FIELDS = 'name email phone role avatar isActive';

// Teacher with its (non-deleted) User. Deleted users are hidden by the softDelete default scope,
// so `userId` comes back null for a deleted teacher.
const loadTeacher = (id) => Teacher.findById(id).populate('userId', USER_FIELDS).lean();

// GET /api/v1/teachers - Admin (active + inactive, ?status= filter), Teacher (active only - colleague picker)
// Soft-deleted teachers are never listed.
// Sort: Active first, then name A-Z. isActive lives on User, not Teacher,
// so paginate() joins Users via $lookup and sorts there. Do NOT pass populate
// here - $lookup already embeds userId with the same USER_FIELDS.
exports.getTeachers = async (req, res, next) => {
  const match = userStatusMatch(req.user.role, req.query.status);
  const eligibleUsers = await User.find(match).select('_id').lean();
  const filter = { userId: { $in: eligibleUsers.map((user) => user._id) } };

  const { data, total, page, pages, limit, hasNextPage, hasPrevPage } = await paginate(
    Teacher,
    filter,
    {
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
    },
  );

  return ApiResponse.send(
    res,
    200,
    {
      teachers: data.map(formatTeacher),
      pagination: { total, page, pages, limit, hasNextPage, hasPrevPage },
    },
    'Teachers fetched successfully',
  );
};

// GET /api/v1/teachers/:id - Admin (active or inactive), Teacher (own profile only)
exports.getTeacherById = async (req, res, next) => {
  const teacher = await loadTeacher(req.params.id);

  if (!teacher || !teacher.userId) return next(new ApiError('Teacher not found', 404));
  // Inactive teachers are only visible to admin.
  if (teacher.userId.isActive === false && req.user.role !== 'admin')
    return next(new ApiError('Teacher not found', 404));

  // A teacher can only view their own profile.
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

// PATCH /api/v1/teachers/:id - Admin Only (inactive teachers can be edited, deleted ones cannot)
exports.updateTeacher = async (req, res, next) => {
  const { name, qualification, dateOfBirth, gender, address } = req.body;

  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));

  // Default scope hides deleted users -> null
  const user = await User.findById(teacher.userId).lean();
  if (!user) return next(new ApiError('Teacher not found', 404));

  // Transaction - Teacher + User must both succeed or both fail.
  // withTransaction handles commit / abort / retry automatically.
  // No try / catch needed here - any throw is caught by asyncHandlerMiddleware in the route.
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Update Teacher profile fields.
      if (qualification !== undefined) teacher.qualification = qualification;
      if (dateOfBirth !== undefined) teacher.dateOfBirth = dateOfBirth;
      if (gender !== undefined) teacher.gender = gender;
      if (address !== undefined) teacher.address = address;
      await teacher.save({ session });

      // Name lives on User, not on the Teacher profile.
      if (name !== undefined) {
        await User.findByIdAndUpdate(teacher.userId, { name }, { runValidators: true, session });
      }
    });
  } finally {
    await session.endSession();
  }

  // Keep the response shape same as list / detail - includes `isActive` via populated User.
  const updated = await loadTeacher(teacher._id);
  return ApiResponse.send(
    res,
    200,
    { teacher: formatTeacher(updated) },
    'Teacher updated successfully',
  );
};

// PATCH /api/v1/teachers/:id/status - Admin Only - Deactivate / reactivate (reversible, NOT a delete)
exports.updateTeacherStatus = async (req, res, next) => {
  const { isActive } = req.body;

  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));

  const user = await User.findById(teacher.userId);
  if (!user) return next(new ApiError('Teacher not found', 404));

  if (user.isActive !== isActive) {
    user.isActive = isActive;
    // Deactivation logs the teacher out everywhere (refresh tokens become invalid).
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

// DELETE /api/v1/teachers/:id - Soft Delete - Admin Only (works for active and inactive teachers)
exports.deleteTeacher = async (req, res, next) => {
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));

  const user = await User.findById(teacher.userId);
  if (!user) return next(new ApiError('Teacher not found', 404));

  // Soft delete the User only (isDeleted + deletedAt + deletedBy, isActive=false); keep the Teacher row for history.
  // Bump refreshTokenVersion in the same save so existing sessions stop working.
  user.refreshTokenVersion = (user.refreshTokenVersion || 0) + 1;
  await user.softDelete(req.user.id);
  return ApiResponse.send(res, 200, null, 'Teacher deleted successfully');
};

// POST /api/v1/teachers/:id/restore - Admin Only - Bring back a soft-deleted teacher (stays inactive until reactivated)
exports.restoreTeacher = async (req, res, next) => {
  const teacher = await Teacher.findById(req.params.id);
  if (!teacher) return next(new ApiError('Teacher not found', 404));

  const user = await User.findById(teacher.userId).setOptions({ withDeleted: true });
  if (!user) return next(new ApiError('Teacher not found', 404));
  if (!user.isDeleted) return next(new ApiError('Teacher is not deleted', 400));

  // While deleted, the email / phone may have been given to someone else - the unique index would reject the restore.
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
