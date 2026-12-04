const Student = require('./student.model');
const ApiError = require('@/utils/apiError');

// Format a Student document into the standard API response shape.
// Renames `userId` to `user`, `classId` to `class`, `sectionId` to `section`, removes `__v`.
// `createdAt` / `updatedAt` are kept for audit / list sorting.
const formatStudent = (student) => {
  if (!student) return null;
  const { userId, classId, sectionId, __v, ...rest } = student;
  return {
    ...rest,
    user: userId, // Populated User object
    class: classId, // Populated Class object
    section: sectionId, // Populated Section object
  };
};

// Fetch a Student by Student._id, but only if its linked User is active.
// Student is a profile only - `isActive` lives on User (global login), not on Student.
// Returns the student doc or null (never throws for inactive / missing).
// `session` is optional - Pass it when called inside a transaction (Allocation create / update).
const getActiveStudentById = async (studentId, session = null) => {
  const query = Student.findOne({ _id: studentId }).populate('userId', 'isActive');
  if (session) query.session(session);
  const student = await query.lean();
  if (!student) return null;
  if (!student.userId?.isActive) return null;
  return student;
};

// Resolve User._id -> Student._id.
// Throws if no Student profile exists or if the linked User is inactive.
// `session` is optional - Pass it when called inside a transaction.
const getStudentIdFromUser = async (userId, session = null) => {
  const query = Student.findOne({ userId }).populate('userId', 'isActive');
  if (session) query.session(session);
  const student = await query.lean();
  if (!student) throw new ApiError('Student profile not found', 404);
  if (!student.userId?.isActive) throw new ApiError('Student profile not found', 404);
  return student._id;
};

module.exports = {
  formatStudent,
  getActiveStudentById,
  getStudentIdFromUser,
};
