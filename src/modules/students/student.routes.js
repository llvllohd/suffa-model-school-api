const express = require('express');
const router = express.Router();

const {
  getStudents,
  getStudentById,
  updateStudent,
  updateStudentStatus,
  resetStudentPassword,
  deleteStudent,
  restoreStudent,
} = require('./student.controller');
const {
  updateStudentSchema,
  studentParamsSchema,
  studentQuerySchema,
  studentStatusSchema,
} = require('./student.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

// GET /api/v1/students - Admin, Teacher
// Query validator added - Invalid classId / sectionId now returns 400, not 500
router.get(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(studentQuerySchema, 'query'),
  asyncHandlerMiddleware(getStudents),
);

// GET /api/v1/students/:id - Admin, Teacher, Student (Own only)
router.get(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher', 'student'),
  validate(studentParamsSchema, 'params'),
  asyncHandlerMiddleware(getStudentById),
);

// PATCH /api/v1/students/:id - Admin Only
router.patch(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(studentParamsSchema, 'params'),
  validate(updateStudentSchema),
  asyncHandlerMiddleware(updateStudent),
);

// PATCH /api/v1/students/:id/status - Admin Only - Deactivate / reactivate
router.patch(
  '/:id/status',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(studentParamsSchema, 'params'),
  validate(studentStatusSchema),
  asyncHandlerMiddleware(updateStudentStatus),
);

// POST /api/v1/students/:id/reset-password - Admin Only - Temp password, log out everywhere
router.post(
  '/:id/reset-password',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(studentParamsSchema, 'params'),
  asyncHandlerMiddleware(resetStudentPassword),
);

// POST /api/v1/students/:id/restore - Admin Only - Restore a soft-deleted student
router.post(
  '/:id/restore',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(studentParamsSchema, 'params'),
  asyncHandlerMiddleware(restoreStudent),
);

// DELETE /api/v1/students/:id - Admin Only - Soft delete
router.delete(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin'),
  validate(studentParamsSchema, 'params'),
  asyncHandlerMiddleware(deleteStudent),
);

module.exports = router;
