const express = require('express');
const router = express.Router();

const {
  getSemesterReport,
  saveSemesterReport,
  getSemesterReportPdf,
} = require('./semesterReport.controller');
const {
  semesterReportQuerySchema,
  saveSemesterReportSchema,
} = require('./semesterReport.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

router.get(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(semesterReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getSemesterReport),
);

router.get(
  '/pdf',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(semesterReportQuerySchema, 'query'),
  asyncHandlerMiddleware(getSemesterReportPdf),
);

router.post(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(saveSemesterReportSchema),
  asyncHandlerMiddleware(saveSemesterReport),
);

module.exports = router;
