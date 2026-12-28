const express = require('express');
const router = express.Router();

const {
  getMergedLessonMarks,
  bulkSaveLessonMarks,
  getTimeGuideSuggestion,
} = require('./lessonMark.controller');
const {
  mergedLessonMarkQuerySchema,
  bulkLessonMarkSchema,
  timeSuggestionQuerySchema,
} = require('./lessonMark.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

router.get(
  '/merged',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(mergedLessonMarkQuerySchema, 'query'),
  asyncHandlerMiddleware(getMergedLessonMarks),
);

router.get(
  '/suggest',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(timeSuggestionQuerySchema, 'query'),
  asyncHandlerMiddleware(getTimeGuideSuggestion),
);

router.post(
  '/bulk',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(bulkLessonMarkSchema),
  asyncHandlerMiddleware(bulkSaveLessonMarks),
);

module.exports = router;
