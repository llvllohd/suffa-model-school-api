const { z } = require('zod');

// Shared by teachers + students (both are User profiles).
//   active   - User.isActive = true
//   inactive - User.isActive = false (deactivated by admin, still visible to admin, can be reactivated)
//   all      - active + inactive. Soft-deleted users are never listed (default scope of the softDelete plugin).
const STATUS_VALUES = ['active', 'inactive', 'all'];

const statusQueryField = z.enum(STATUS_VALUES, { error: () => 'Status must be active, inactive or all' }).optional();

// PATCH /:id/status body - strict, only isActive
const statusBodySchema = z
  .object({
    isActive: z.boolean({ error: (issue) => (issue.input === undefined ? 'isActive is required' : 'isActive must be true or false') }),
  })
  .strict();

// Populate `match` for the User of a profile list.
// Non-admin callers (teacher picking a colleague, etc.) only ever see active users.
const userStatusMatch = (role, status) => {
  const effective = role === 'admin' ? status || 'all' : 'active';
  if (effective === 'active') return { isActive: true };
  if (effective === 'inactive') return { isActive: false };
  return {};
};

module.exports = { statusQueryField, statusBodySchema, userStatusMatch };
