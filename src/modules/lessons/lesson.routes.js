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

router.post(
  '/',
  isAuthenticatedUser,
  authorizeRoles('admin', 'teacher'),
  validate(createLessonSchema),
  asyncHandlerMiddleware(createLesson),
);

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
