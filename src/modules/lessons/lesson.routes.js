const express = require('express');
const router = express.Router();

const {
  createLesson,
  getLessons,
  getLessonById,
  updateLesson,
  deleteLesson,
} = require('./lesson.controller');
const {
  createLessonSchema,
  updateLessonSchema,
  getLessonsQuerySchema,
  lessonParamsSchema,
} = require('./lesson.validator');
const { validate } = require('@/middlewares/validate.middleware');
const { isAuthenticatedUser, authorizeRoles } = require('@/middlewares/auth.middleware');
const asyncHandlerMiddleware = require('@/middlewares/asyncHandler.middleware');

// Create lesson - classIds and sectionIds are optional in body
// Empty or missing classIds means all classes
// Empty or missing sectionIds means all sections
router.post(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(createLessonSchema),
  asyncHandlerMiddleware(createLesson),
);

// Get lessons - optional classId and sectionId query filters
// If sent, only lessons applicable to that class/section are returned
router.get(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(getLessonsQuerySchema, 'query'),
  asyncHandlerMiddleware(getLessons),
);

router.get(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(lessonParamsSchema, 'params'),
  asyncHandlerMiddleware(getLessonById),
);

// Update lesson - classIds and sectionIds can be changed here
// Controller checks marks existence before allowing scope narrowing
router.patch(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(lessonParamsSchema, 'params'),
  validate(updateLessonSchema),
  asyncHandlerMiddleware(updateLesson),
);

router.delete(
  '/:id',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(lessonParamsSchema, 'params'),
  asyncHandlerMiddleware(deleteLesson),
);

module.exports = router;
