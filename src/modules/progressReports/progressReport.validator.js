const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const objectIdField = (fieldName) =>
  reqString(`${fieldName} is required`, `${fieldName} must be a string`)
    .trim()
    .min(1, `${fieldName} is required`)
    .regex(/^[0-9a-fA-F]{24}$/, `${fieldName} is invalid`);

const semesterField = z.coerce
  .number({ error: () => 'Semester must be a number' })
  .int('Semester must be a whole number')
  .min(1, 'Semester must be 1 or 2')
  .max(2, 'Semester must be 1 or 2');

const academicYearField = z.coerce
  .number({ error: () => 'Academic year must be a number' })
  .int('Academic year must be a whole number')
  .min(2000, 'Academic year is invalid')
  .max(2100, 'Academic year is invalid');

// GET /api/v1/progress-reports/formative?classId=...&sectionId=...&stage=FA1&academicYear=2026&subjectId=...
// Only FA stages. There is no formative report for SA.
const getFormativeReportQuerySchema = z
  .object({
    classId: objectIdField('Class'),
    sectionId: objectIdField('Section'),
    stage: z.enum(['FA1', 'FA2', 'FA3', 'FA4'], {
      error: () => 'Stage must be FA1, FA2, FA3 or FA4',
    }),
    academicYear: academicYearField,
    subjectId: objectIdField('Subject').optional(),
  })
  .strict();

// GET /api/v1/progress-reports/fa-semester?classId=...&sectionId=...&subjectId=...&studentId=...&semester=1&academicYear=2026
const getFaSemesterCalculationQuerySchema = z
  .object({
    classId: objectIdField('Class'),
    sectionId: objectIdField('Section'),
    subjectId: objectIdField('Subject'),
    studentId: objectIdField('Student'),
    semester: semesterField,
    academicYear: academicYearField,
  })
  .strict();

module.exports = {
  getFormativeReportQuerySchema,
  getFaSemesterCalculationQuerySchema,
};
