const { z } = require('zod');

// Helper - V4 - Same as auth.validator.js + user.validator.js
const reqString = (requiredMsg, typeMsg) =>
  z.string({
    error: (issue) => (issue.input === undefined ? requiredMsg : typeMsg || requiredMsg),
  });

const nameField = reqString('Category name is required', 'Category name must be a string')
  .trim()
  .min(1, 'Category name is required')
  .min(2, 'Category name must be at least 2 characters')
  .max(50, 'Category name cannot exceed 50 characters');

const fullFormField = reqString('Full form must be a string', 'Full form must be a string')
  .trim()
  .max(100, 'Full form cannot exceed 100 characters')
  .optional();

const typeField = z
  .enum(['time', 'marks'], { error: () => 'Category type must be time or marks' })
  .optional();

const createCategorySchema = z
  .object({
    name: nameField,
    fullForm: fullFormField,
    type: typeField,
  })
  .strict();

// PATCH - No isActive - isActive changes ONLY via DELETE endpoint
const updateCategorySchema = z
  .object({
    name: nameField.optional(),
    fullForm: fullFormField,
    type: typeField,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update',
  });

const categoryParamsSchema = z
  .object({
    id: reqString('Category id is required', 'Category id must be a string')
      .trim()
      .min(1, 'Category id is required')
      .regex(/^[0-9a-fA-F]{24}$/, 'Category id is invalid'),
  })
  .strict();

module.exports = { createCategorySchema, updateCategorySchema, categoryParamsSchema };
