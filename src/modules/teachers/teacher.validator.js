const { z } = require('zod');
const { statusQueryField, statusBodySchema } = require('../../utils/userStatus');

const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const nameField = reqString('Name is required', 'Name must be a string')
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(50, 'Name cannot exceed 50 characters');

const dobField = z.coerce
  .date({ error: () => 'Date of Birth is invalid' })
  .refine((d) => d <= new Date(), { message: 'Date of birth cannot be in future' })
  .optional();

const genderField = z
  .enum(['Male', 'Female'], { error: () => 'Gender must be Male or Female' })
  .optional();

const addressField = reqString('Address is required', 'Address must be a string')
  .trim()
  .min(1, 'Address is required')
  .max(500, 'Address cannot exceed 500 characters')
  .optional();

const qualificationField = reqString('Qualification is required', 'Qualification must be a string')
  .trim()
  .min(1, 'Qualification is required')
  .max(100, 'Qualification cannot exceed 100 characters')
  .optional();

const objectIdField = (label) =>
  reqString(`${label} is required`, `${label} must be a string`)
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, `${label} is invalid`);

// Replaces the teacher's whole list. Empty array clears all assignments.
const attendanceAssignmentsField = z
  .array(
    z
      .object({
        classId: objectIdField('Class id'),
        sectionId: objectIdField('Section id'),
        isClassTeacher: z.boolean({ error: 'isClassTeacher must be a boolean' }).optional().default(false),
      })
      .strict(),
    { error: 'attendanceAssignments must be an array' },
  )
  .max(50, 'Too many attendance assignments')
  .superRefine((items, ctx) => {
    const seen = new Set();
    items.forEach((item, index) => {
      const key = `${item.classId}:${item.sectionId}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [index], message: 'Duplicate class and section in attendanceAssignments' });
      }
      seen.add(key);
    });
  })
  .optional();

const updateTeacherSchema = z
  .object({
    name: nameField.optional(),
    qualification: qualificationField,
    dateOfBirth: dobField,
    gender: genderField,
    address: addressField,
    attendanceAssignments: attendanceAssignmentsField,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update',
  });

const teacherParamsSchema = z
  .object({
    id: reqString('Teacher id is required', 'Teacher id must be a string')
      .trim()
      .min(1, 'Teacher id is required')
      .regex(/^[0-9a-fA-F]{24}$/, 'Teacher id is invalid'),
  })
  .strict();

const teacherQuerySchema = z
  .object({
    status: statusQueryField,
    search: z.string().trim().min(1).max(100).optional(),
    page: z.coerce.number().int().min(1).default(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(10).optional(),
  })
  .strict();

module.exports = {
  updateTeacherSchema,
  teacherParamsSchema,
  teacherQuerySchema,
  teacherStatusSchema: statusBodySchema,
};
