const express = require('express');
const router = express.Router();
const {
  getProgressReport,
  getClassProgressReports,
  getLessonMonthlyReport,
  getFaSemesterCalculation,
} = require('./progressReport.controller');
const {
  getProgressReportQuerySchema,
  getClassProgressReportQuerySchema,
  getLessonMonthlyReportQuerySchema,
  getFaSemesterCalculationQuerySchema,
} = require('./progressReport.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

// IMPORTANT: /class must be defined before / - otherwise Express will treat /class as the / route
router.get(
  '/class',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getClassProgressReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getClassProgressReports),
);

router.get(
  '/lesson-monthly',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getLessonMonthlyReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getLessonMonthlyReport),
);

router.get(
  '/fa-semester',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getFaSemesterCalculationQuerySchema, 'query'),
  asyncHandlerMiddleware(getFaSemesterCalculation),
);

router.get(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher', 'student'),
  validate(getProgressReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getProgressReport),
);

module.exports = router;
