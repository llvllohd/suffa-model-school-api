const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const objectIdField = (label) =>
  reqString(`${label} is required`, `${label} must be a string`)
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, `${label} is invalid`);

const timeField = z
  .string({ error: () => 'Time must be a string' })
  .trim()
  .regex(/^\d+:[0-5]\d$/, 'Time must use M:SS format');

const dateField = z
  .string({ error: () => 'Date must be a string' })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format');

const entryValueSchema = z
  .object({
    marks: z
      .number({ error: () => 'Marks must be a number' })
      .nullable()
      .optional(),
    time: timeField.optional(),
    date: dateField.optional(),
  })
  .strict();

const entriesSchema = z.record(z.string(), entryValueSchema);

const lessonEntryParamsSchema = z
  .object({
    id: reqString('Lesson id is required', 'Lesson id must be a string')
      .trim()
      .regex(/^[0-9a-fA-F]{24}$/, 'Lesson id is invalid'),
  })
  .strict();

const mergedLessonEntryQuerySchema = z
  .object({
    lessonId: objectIdField('Lesson id'),
    classId: objectIdField('Class id'),
    sectionId: objectIdField('Section id'),
  })
  .strict();

const bulkLessonEntrySchema = z
  .object({
    lessonId: objectIdField('Lesson id'),
    classId: objectIdField('Class id'),
    sectionId: objectIdField('Section id'),
    entries: z
      .array(
        z
          .object({
            studentId: objectIdField('Student id'),
            entries: entriesSchema,
          })
          .strict(),
      )
      .min(1, 'At least one student entry is required')
      .max(500, 'Cannot save more than 500 student entries'),
  })
  .strict();

const timeSuggestionQuerySchema = z
  .object({
    lessonId: objectIdField('Lesson id'),
    categoryId: objectIdField('Category id'),
    time: timeField,
  })
  .strict();

module.exports = {
  lessonEntryParamsSchema,
  mergedLessonEntryQuerySchema,
  bulkLessonEntrySchema,
  timeSuggestionQuerySchema,
};
