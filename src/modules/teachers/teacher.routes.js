const express = require('express');
const router = express.Router();

const {
  getTeachers,
  getMyAttendanceClasses,
  getTeacherById,
  updateTeacher,
  updateTeacherStatus,
  deleteTeacher,
  restoreTeacher,
  resetTeacherPassword,
} = require('./teacher.controller');
const {
  updateTeacherSchema,
  teacherParamsSchema,
  teacherQuerySchema,
  teacherStatusSchema,
} = require('./teacher.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

// GET /api/v1/teachers?status=active|inactive|all - Admin (all by default), Teacher (active only - needed to share an assignment with a colleague)
router.get(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(teacherQuerySchema, 'query'),
  asyncHandlerMiddleware(getTeachers),
);

// GET /api/v1/teachers/me/attendance-classes - Teacher only. Must be declared before /:id
router.get(
  '/me/attendance-classes',
  isAuthenticatedUser,
  authorizeRoles('teacher'),
  asyncHandlerMiddleware(getMyAttendanceClasses),
);

// GET /api/v1/teachers/:id - Admin, Teacher
router.get(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(teacherParamsSchema, 'params'),
  asyncHandlerMiddleware(getTeacherById),
);

// PATCH /api/v1/teachers/:id - Admin Only
router.patch(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(teacherParamsSchema, 'params'),
  validate(updateTeacherSchema),
  asyncHandlerMiddleware(updateTeacher),
);

// PATCH /api/v1/teachers/:id/status - Admin Only - Deactivate / reactivate
router.patch(
  '/:id/status',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(teacherParamsSchema, 'params'),
  validate(teacherStatusSchema),
  asyncHandlerMiddleware(updateTeacherStatus),
);

// POST /api/v1/teachers/:id/reset-password - Admin Only - Generate new temp password, return once
router.post(
  '/:id/reset-password',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(teacherParamsSchema, 'params'),
  asyncHandlerMiddleware(resetTeacherPassword),
);

// POST /api/v1/teachers/:id/restore - Admin Only - Restore a soft-deleted teacher
router.post(
  '/:id/restore',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(teacherParamsSchema, 'params'),
  asyncHandlerMiddleware(restoreTeacher),
);

// DELETE /api/v1/teachers/:id - Admin Only - Soft delete
router.delete(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(teacherParamsSchema, 'params'),
  asyncHandlerMiddleware(deleteTeacher),
);

module.exports = router;
