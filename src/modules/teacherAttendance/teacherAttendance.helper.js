const formatTeacherAttendance = (doc) => {
  if (!doc) return null;
  const { records, takenByAdminId, __v, ...rest } = doc;
  return {
    ...rest,
    takenByAdmin: takenByAdminId ? { _id: takenByAdminId._id, name: takenByAdminId.name, email: takenByAdminId.email } : null,
    records: (records || []).map((r) => ({
      teacher: r.teacherId,
      status: r.status,
      reason: r.reason || '',
    })),
  };
};

const populateTeacherAttendance = (query) =>
  query
    // Attendance is history - soft-deleted teachers / admin must still show their name (withDeleted)
    .populate({ path: 'takenByAdminId', select: 'name email', options: { withDeleted: true } })
    .populate({
      path: 'records.teacherId',
      populate: { path: 'userId', select: 'name email phone role avatar isActive', options: { withDeleted: true } },
    });

module.exports = { formatTeacherAttendance, populateTeacherAttendance };
