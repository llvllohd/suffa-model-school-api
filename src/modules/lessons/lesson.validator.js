const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const objectIdField = (label) =>
  reqString(`${label} is required`, `${label} must be a string`)
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, `${label} is invalid`);

const timeField = reqString('Time is required', 'Time must be a string')
  .trim()
  .regex(/^\d+:[0-5]\d$/, 'Time must use M:SS format');

const timeGuideItem = z
  .object({
    marks: z
      .number({ error: () => 'Guide marks are required' })
      .min(0, 'Guide marks cannot be negative')
      .max(1000, 'Guide marks cannot exceed 1000'),
    maxTime: timeField,
  })
  .strict();

const lessonCategoryItem = z
  .object({
    categoryId: objectIdField('Category id'),
    maxMarks: z
      .number({ error: () => 'Max Marks is required' })
      .positive('Max Marks must be greater than 0')
      .max(1000, 'Max Marks cannot exceed 1000'),
    timeGuide: z.array(timeGuideItem).max(20, 'Cannot have more than 20 time guide entries').optional(),
  })
  .strict();

const lessonCategoriesField = z
  .array(lessonCategoryItem)
  .min(1, 'At least one category is required')
  .max(20, 'Cannot have more than 20 categories')
  .refine(
    (categories) => new Set(categories.map((category) => category.categoryId)).size === categories.length,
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
    order: z
      .number({ error: () => 'Lesson order is required' })
      .int('Lesson order must be a whole number')
      .min(1, 'Lesson order must be at least 1')
      .max(6, 'Lesson order cannot exceed 6'),
    semester: z
      .number({ error: () => 'Semester is required' })
      .int('Semester must be a whole number')
      .min(1, 'Semester must be 1 or 2')
      .max(2, 'Semester must be 1 or 2'),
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
    order: z
      .number({ error: () => 'Lesson order must be a number' })
      .int('Lesson order must be a whole number')
      .min(1, 'Lesson order must be at least 1')
      .max(6, 'Lesson order cannot exceed 6')
      .optional(),
    semester: z
      .number({ error: () => 'Semester must be a number' })
      .int('Semester must be a whole number')
      .min(1, 'Semester must be 1 or 2')
      .max(2, 'Semester must be 1 or 2')
      .optional(),
    categories: lessonCategoriesField.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update',
  });

const getLessonsQuerySchema = z
  .object({
    subjectId: objectIdField('Subject id').optional(),
    semester: z.coerce
      .number({ error: () => 'Semester must be a number' })
      .int('Semester must be a whole number')
      .min(1, 'Semester must be 1 or 2')
      .max(2, 'Semester must be 1 or 2')
      .optional(),
    page: z.coerce.number().int().min(1).default(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(10).optional(),
  })
  .strict();

module.exports = {
  createLessonSchema,
  updateLessonSchema,
  getLessonsQuerySchema,
  lessonParamsSchema,
};
