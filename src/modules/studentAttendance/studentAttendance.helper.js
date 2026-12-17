const { formatTeacher } = require('../teachers/teacher.helper');

const formatAttendance = (doc) => {
  if (!doc) return null;
  const { records, takenByTeacherId, __v, ...rest } = doc;
  return {
    ...rest,
    takenByTeacher: formatTeacher(takenByTeacherId),
    records: (records || []).map((r) => ({
      student: r.studentId,
      status: r.status,
      reason: r.reason || '',
    })),
  };
};

const populateAttendance = (query) =>
  query
    .populate('classId', 'name')
    .populate('sectionId', 'name')
    .populate({
      path: 'records.studentId',
      select: 'rollNumber classId sectionId userId',
      // Attendance is history - a soft-deleted student / teacher must still show their name (withDeleted)
      populate: { path: 'userId', select: 'name phone email', options: { withDeleted: true } },
    })
    .populate({
      path: 'takenByTeacherId',
      populate: { path: 'userId', select: 'name email phone role avatar isActive', options: { withDeleted: true } },
    });

const calculateMonthlyAttendance = (docs, studentId) => {
  let totalPresent = 0;
  let totalAbsent = 0;
  const absentDays = [];

  docs.forEach((doc) => {
    const record = (doc.records || []).find((item) => String(item.studentId) === String(studentId));
    if (!record) return;
    if (record.status === 'Present') {
      totalPresent += 1;
    } else {
      totalAbsent += 1;
      absentDays.push({ date: doc.date, reason: record.reason || '' });
    }
  });

  const totalDays = totalPresent + totalAbsent;
  return {
    totalDays,
    totalPresent,
    totalAbsent,
    percentage: totalDays > 0 ? Number(((totalPresent / totalDays) * 100).toFixed(1)) : 0,
    absentDays,
  };
};

module.exports = { formatAttendance, populateAttendance, calculateMonthlyAttendance };
