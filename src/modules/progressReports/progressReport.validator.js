const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) => z.string({ error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg) });

const objectIdField = (fieldName) =>
  reqString(`${fieldName} is required`, `${fieldName} must be a string`)
    .trim()
    .min(1, `${fieldName} is required`)
    .regex(/^[0-9a-fA-F]{24}$/, `${fieldName} is invalid`);

const monthKeyField = reqString('Month key is required', 'Month key must be a string')
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month key must be YYYY-MM format');

// GET /api/v1/progress-reports?studentId=...&monthKey=2026-11
const getProgressReportQuerySchema = z
  .object({
    studentId: objectIdField('Student'),
    monthKey: monthKeyField,
  })
  .strict();

// GET /api/v1/progress-reports/class?classId=...&sectionId=...&monthKey=2026-11
const getClassProgressReportQuerySchema = z
  .object({
    classId: objectIdField('Class'),
    sectionId: objectIdField('Section'),
    monthKey: monthKeyField,
    page: z.coerce.number().int().min(1).default(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
  })
  .strict();

const getLessonMonthlyReportQuerySchema = z
  .object({
    classId: objectIdField('Class'),
    sectionId: objectIdField('Section'),
    month: monthKeyField,
    subjectId: objectIdField('Subject').optional(),
  })
  .strict();

const getFaSemesterCalculationQuerySchema = z
  .object({
    classId: objectIdField('Class'),
    sectionId: objectIdField('Section'),
    subjectId: objectIdField('Subject'),
    studentId: objectIdField('Student'),
    semester: z.coerce
      .number({ error: () => 'Semester must be a number' })
      .int('Semester must be a whole number')
      .min(1, 'Semester must be 1 or 2')
      .max(2, 'Semester must be 1 or 2'),
  })
  .strict();

module.exports = {
  getProgressReportQuerySchema,
  getClassProgressReportQuerySchema,
  getLessonMonthlyReportQuerySchema,
  getFaSemesterCalculationQuerySchema,
};
