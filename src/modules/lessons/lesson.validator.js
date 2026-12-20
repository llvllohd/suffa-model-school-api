const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

// Required and wrong type must not share one message.
// Sending "25" instead of 25 used to report "Max Marks is required".
const reqNumber = (requiredMsg, typeMsg) =>
  z.number({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg),
  });

const objectIdField = (label) =>
  reqString(`${label} is required`, `${label} must be a string`)
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, `${label} is invalid`);

const timeField = reqString('Time is required', 'Time must be a string')
  .trim()
  .regex(/^\d+:[0-5]\d$/, 'Time must use M:SS format');

const semesterField = (requiredMsg) =>
  reqNumber(requiredMsg, 'Semester must be a number')
    .int('Semester must be a whole number')
    .min(1, 'Semester must be 1 or 2')
    .max(2, 'Semester must be 1 or 2');

const calendarMonthField = (requiredMsg) =>
  reqNumber(requiredMsg, 'Calendar month must be a number')
    .int('Calendar month must be a whole number')
    .min(1, 'Calendar month must be between 1 and 12')
    .max(12, 'Calendar month must be between 1 and 12');

const academicYearField = (requiredMsg) =>
  reqNumber(requiredMsg, 'Academic year must be a number')
    .int('Academic year must be a whole number')
    .min(2000, 'Academic year is invalid')
    .max(2100, 'Academic year is invalid');

const timeGuideItem = z
  .object({
    marks: reqNumber('Guide marks are required', 'Guide marks must be a number')
      .min(0, 'Guide marks cannot be negative')
      .max(1000, 'Guide marks cannot exceed 1000'),
    maxTime: timeField,
  })
  .strict();

const lessonCategoryItem = z
  .object({
    categoryId: objectIdField('Category id'),
    // Same floor as the model - 0.05 must fail here, not in Mongoose
    maxMarks: reqNumber('Max Marks is required', 'Max Marks must be a number')
      .min(0.1, 'Max Marks must be greater than 0')
      .max(1000, 'Max Marks cannot exceed 1000'),
    order: reqNumber('Order must be a number', 'Order must be a number')
      .int('Order must be a whole number')
      .min(1, 'Order must be at least 1')
      .optional(),
    timeGuide: z
      .array(timeGuideItem)
      .max(20, 'Cannot have more than 20 time guide entries')
      .optional(),
  })
  .strict();

const lessonCategoriesField = z
  .array(lessonCategoryItem)
  .min(1, 'At least one category is required')
  .max(20, 'Cannot have more than 20 categories')
  .refine(
    (categories) =>
      new Set(categories.map((category) => category.categoryId)).size === categories.length,
    { message: 'Duplicate category in Lesson' },
  );

const lessonParamsSchema = z
  .object({
    id: reqString('Lesson id is required', 'Lesson id must be a string')
      .trim()
      .regex(/^[0-9a-fA-F]{24}$/, 'Lesson id is invalid'),
  })
  .strict();

const createLessonSchema = z
  .object({
    subjectId: objectIdField('Subject id'),
    name: reqString('Lesson name is required', 'Lesson name must be a string')
      .trim()
      .min(2, 'Lesson name must be at least 2 characters')
      .max(100, 'Lesson name cannot exceed 100 characters'),
    shortName: reqString('Short name is required', 'Short name must be a string')
      .trim()
      .min(1, 'Short name is required')
      .max(30, 'Short name cannot exceed 30 characters'),
    order: reqNumber('Lesson order is required', 'Lesson order must be a number')
      .int('Lesson order must be a whole number')
      .min(1, 'Lesson order must be at least 1')
      .max(6, 'Lesson order cannot exceed 6'),
    semester: semesterField('Semester is required'),
    calendarMonth: calendarMonthField('Calendar month is required'),
    academicYear: academicYearField('Academic year is required'),
    categories: lessonCategoriesField,
  })
  .strict();

const updateLessonSchema = z
  .object({
    subjectId: objectIdField('Subject id').optional(),
    name: reqString('Lesson name is required', 'Lesson name must be a string')
      .trim()
      .min(2, 'Lesson name must be at least 2 characters')
      .max(100, 'Lesson name cannot exceed 100 characters')
      .optional(),
    shortName: reqString('Short name is required', 'Short name must be a string')
      .trim()
      .min(1, 'Short name is required')
      .max(30, 'Short name cannot exceed 30 characters')
      .optional(),
    order: reqNumber('Lesson order must be a number', 'Lesson order must be a number')
      .int('Lesson order must be a whole number')
      .min(1, 'Lesson order must be at least 1')
      .max(6, 'Lesson order cannot exceed 6')
      .optional(),
    semester: semesterField('Semester must be a number').optional(),
    calendarMonth: calendarMonthField('Calendar month must be a number').optional(),
    academicYear: academicYearField('Academic year must be a number').optional(),
    categories: lessonCategoriesField.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update',
  });

// Query values always arrive as strings, so coercion is required here.
const getLessonsQuerySchema = z
  .object({
    subjectId: objectIdField('Subject id').optional(),
    semester: z.coerce
      .number({ error: () => 'Semester must be a number' })
      .int('Semester must be a whole number')
      .min(1, 'Semester must be 1 or 2')
      .max(2, 'Semester must be 1 or 2')
      .optional(),
    calendarMonth: z.coerce
      .number({ error: () => 'Calendar month must be a number' })
      .int('Calendar month must be a whole number')
      .min(1, 'Calendar month must be between 1 and 12')
      .max(12, 'Calendar month must be between 1 and 12')
      .optional(),
    academicYear: z.coerce
      .number({ error: () => 'Academic year must be a number' })
      .int('Academic year must be a whole number')
      .min(2000, 'Academic year is invalid')
      .max(2100, 'Academic year is invalid')
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
  })
  .strict();

module.exports = {
  createLessonSchema,
  updateLessonSchema,
  getLessonsQuerySchema,
  lessonParamsSchema,
};
