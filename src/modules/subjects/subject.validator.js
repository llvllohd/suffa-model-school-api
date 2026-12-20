const { z } = require('zod');

// Helper - V4 - SAME as category.validator.js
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

const objectIdField = (fieldName) =>
  reqString(`${fieldName} is required`, `${fieldName} must be a string`)
    .trim()
    .min(1, `${fieldName} is required`)
    .regex(/^[0-9a-fA-F]{24}$/, `${fieldName} is invalid`);

// Same as Category - min 2, not 1 like Class
const nameField = reqString('Subject name is required', 'Subject name must be a string')
  .trim()
  .min(2, 'Subject name must be at least 2 characters')
  .max(50, 'Subject name cannot exceed 50 characters');

// null clears the field on update
const displayNameField = reqString('Display name must be a string', 'Display name must be a string')
  .trim()
  .min(2, 'Display name must be at least 2 characters')
  .max(50, 'Display name cannot exceed 50 characters')
  .nullable()
  .optional();

const codeField = reqString('Subject code must be a string', 'Subject code must be a string')
  .trim()
  .min(1, 'Subject code is required')
  .max(30, 'Subject code cannot exceed 30 characters')
  .nullable()
  .optional();

const defaultCategoryItem = z
  .object({
    categoryId: objectIdField('Category id'),
    // Same floor as Lesson - defaults are copied into a Lesson
    maxMarks: reqNumber('Max Marks is required', 'Max Marks must be a number')
      .min(0.1, 'Max Marks must be greater than 0')
      .max(1000, 'Max Marks cannot exceed 1000'),
    order: reqNumber('Order must be a number', 'Order must be a number')
      .int('Order must be a whole number')
      .min(1, 'Order must be at least 1')
      .optional(),
  })
  .strict();

const defaultCategoriesField = z
  .array(defaultCategoryItem)
  .max(20, 'Cannot have more than 20 categories')
  .optional();

const createSubjectSchema = z
  .object({
    name: nameField,
    displayName: displayNameField,
    code: codeField,
    defaultCategories: defaultCategoriesField,
  })
  .strict();

// PATCH - Both optional, but at least 1 required
// { "name": "English" } - valid | { "defaultCategories": [...] } - valid | { "defaultCategories": [] } - valid, Clear all | {} - invalid
const updateSubjectSchema = z
  .object({
    name: nameField.optional(),
    displayName: displayNameField,
    code: codeField,
    defaultCategories: defaultCategoriesField,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update',
  });

const subjectParamsSchema = z
  .object({
    id: reqString('Subject id is required', 'Subject id must be a string')
      .trim()
      .min(1, 'Subject id is required')
      .regex(/^[0-9a-fA-F]{24}$/, 'Subject id is invalid'),
  })
  .strict();

module.exports = { createSubjectSchema, updateSubjectSchema, subjectParamsSchema };
