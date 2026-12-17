const express = require('express');
const router = express.Router();

const {
  getMergedLessonEntries,
  bulkSaveLessonEntries,
  getTimeGuideSuggestion,
} = require('./lessonEntry.controller');
const {
  mergedLessonEntryQuerySchema,
  bulkLessonEntrySchema,
  timeSuggestionQuerySchema,
  lessonEntryParamsSchema,
} = require('./lessonEntry.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

router.get(
  '/merged',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(mergedLessonEntryQuerySchema, 'query'),
  asyncHandlerMiddleware(getMergedLessonEntries),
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
  validate(bulkLessonEntrySchema),
  asyncHandlerMiddleware(bulkSaveLessonEntries),
);

module.exports = router;
