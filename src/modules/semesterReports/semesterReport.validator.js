const { z } = require('zod');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const objectIdField = (label) =>
  reqString(`${label} is required`, `${label} must be a string`)
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, `${label} is invalid`);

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

const textField = (label, max) =>
  z
    .string({ error: () => `${label} must be a string` })
    .trim()
    .max(max, `${label} cannot exceed ${max} characters`);

const semesterReportQuerySchema = z
  .object({
    classId: objectIdField('Class id'),
    sectionId: objectIdField('Section id'),
    studentId: objectIdField('Student id'),
    semester: semesterField,
    academicYear: academicYearField,
  })
  .strict();

const saveSemesterReportSchema = z
  .object({
    studentId: objectIdField('Student id'),
    classId: objectIdField('Class id'),
    sectionId: objectIdField('Section id'),
    semester: semesterField,
    academicYear: academicYearField,
    remarks: textField('Remarks', 2000).optional().default(''),
    achievements: textField('Achievements', 2000).optional().default(''),
    status: z.enum(['draft', 'final'], { error: () => 'Status must be draft or final' }).optional(),
  })
  .strict();

module.exports = { semesterReportQuerySchema, saveSemesterReportSchema };
