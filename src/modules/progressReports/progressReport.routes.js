const express = require('express');
const router = express.Router();
const { getFormativeReport, getFaSemesterCalculation } = require('./progressReport.controller');
const {
  getFormativeReportQuerySchema,
  getFaSemesterCalculationQuerySchema,
} = require('./progressReport.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

router.get(
  '/formative',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getFormativeReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getFormativeReport),
);

router.get(
  '/fa-semester',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getFaSemesterCalculationQuerySchema, 'query'),
  asyncHandlerMiddleware(getFaSemesterCalculation),
);

module.exports = router;
