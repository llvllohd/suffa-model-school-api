const StudentAttendance = require('./studentAttendance.model');
const Student = require('../students/student.model');
const Class = require('../classes/class.model');
const Section = require('../sections/section.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const paginate = require('@/utils/paginate');
const { formatAttendance, populateAttendance, calculateMonthlyAttendance } = require('./studentAttendance.helper');
const { getTeacherIdFromUser, hasAttendanceAssignment } = require('../teachers/teacher.helper');

// Teacher access = admin-set attendance assignment for this class + section (SubjectAllocation is not used)
// Admin cannot take attendance - Section 3 Permission Table
const assertTeacherAttendanceAccess = async (req, classId, sectionId, message) => {
  const teacherId = await getTeacherIdFromUser(req.user.id);
  if (!(await hasAttendanceAssignment(teacherId, classId, sectionId))) throw new ApiError(message, 403);
  return teacherId;
};

// POST /api/v1/student-attendance - Teacher takes full class attendance in one call
// Role: teacher only - Admin cannot take student attendance
// Second POST same class + section + date = Update, not duplicate
exports.upsertStudentAttendance = async (req, res, next) => {
  const { classId, sectionId, date, records } = req.body;

  const teacherId = await assertTeacherAttendanceAccess(req, classId, sectionId, 'Not authorized to take attendance for this class and section');

  const [classDoc, sectionDoc] = await Promise.all([
    Class.exists({ _id: classId, isActive: true }),
    Section.exists({ _id: sectionId, classId, isActive: true }),
  ]);
  if (!classDoc) throw new ApiError('Class not found', 404);
  if (!sectionDoc) throw new ApiError('Section not found for this class', 404);

  // Duplicate student in same call - reject before any save
  const seenStudents = new Set();
  for (const record of records) {
    const key = String(record.studentId);
    if (seenStudents.has(key)) throw new ApiError(`Duplicate student in records: ${record.studentId}`, 400);
    seenStudents.add(key);
  }

  // Partial records = data loss - Full class is required
  // If teacher sends only 5 of 30 students, remaining 25 would be deleted on update
  const students = await Student.find({ classId, sectionId }).populate('userId', 'isActive').lean();
  // Deleted users populate as null (default scope) - require explicit isActive === true
  const activeStudentIds = new Set(students.filter((s) => s.userId?.isActive === true).map((s) => String(s._id)));

  for (const record of records) {
    if (!activeStudentIds.has(String(record.studentId))) {
      throw new ApiError(`Student ${record.studentId} is not an active student of this class and section`, 400);
    }
  }
  if (records.length !== activeStudentIds.size) {
    throw new ApiError(`Attendance for all ${activeStudentIds.size} students is required, got ${records.length}`, 400);
  }

  const normalizedRecords = records.map((record) => ({
    studentId: record.studentId,
    status: record.status,
    reason: record.status === 'Absent' ? record.reason || '' : '',
  }));

  // Atomic upsert - 2 concurrent POSTs never hit duplicate key, the second becomes an update
  // NOTE: findOneAndUpdate does not trigger pre('save'), so totals are calculated here
  const totalPresent = normalizedRecords.filter((r) => r.status === 'Present').length;
  const totalAbsent = normalizedRecords.filter((r) => r.status === 'Absent').length;

  const existed = await StudentAttendance.exists({ classId, sectionId, date });

  const doc = await StudentAttendance.findOneAndUpdate(
    { classId, sectionId, date },
    {
      $set: {
        records: normalizedRecords,
        takenByTeacherId: teacherId,
        totalPresent,
        totalAbsent,
      },
      $setOnInsert: { classId, sectionId, date },
    },
    { new: true, upsert: true, runValidators: true },
  );

  const populated = await populateAttendance(StudentAttendance.findById(doc._id)).lean();
  if (existed) {
    return ApiResponse.send(res, 200, { attendance: formatAttendance(populated) }, 'Student attendance updated successfully');
  }
  return ApiResponse.send(res, 201, { attendance: formatAttendance(populated) }, 'Student attendance saved successfully');
};

// GET /api/v1/student-attendance?classId=&sectionId=&date=&monthKey= - Admin: all, Teacher: own class
exports.getStudentAttendance = async (req, res, next) => {
  const filter = {};
  if (req.query.classId) filter.classId = req.query.classId;
  if (req.query.sectionId) filter.sectionId = req.query.sectionId;
  if (req.query.date) filter.date = req.query.date;
  else if (req.query.monthKey) filter.date = { $regex: `^${req.query.monthKey}` };

  if (req.user.role === 'teacher') {
    if (!req.query.classId || !req.query.sectionId) {
      return next(new ApiError('classId and sectionId are required for teacher', 400));
    }
    // Teacher must be assigned to this class + section, not just pass classId
    await assertTeacherAttendanceAccess(req, req.query.classId, req.query.sectionId, 'Not authorized to view this class attendance');
  }

  const { data, total, page, pages, limit, hasNextPage, hasPrevPage } = await paginate(StudentAttendance, filter, {
    page: req.query.page,
    limit: req.query.limit,
    sort: { date: -1 },
    populate: populateAttendance,
  });

  return ApiResponse.send(
    res,
    200,
    {
      attendance: data.map(formatAttendance),
      pagination: { total, page, pages, limit, hasNextPage, hasPrevPage },
    },
    'Student attendance fetched successfully',
  );
};

// GET /api/v1/student-attendance/:id - Admin: any, Teacher: own class only
exports.getStudentAttendanceById = async (req, res, next) => {
  const doc = await populateAttendance(StudentAttendance.findById(req.params.id)).lean();
  if (!doc) return next(new ApiError('Attendance not found', 404));

  // Teacher cannot view any :id - must be assigned to this class + section
  if (req.user.role === 'teacher') {
    await assertTeacherAttendanceAccess(req, doc.classId?._id || doc.classId, doc.sectionId?._id || doc.sectionId, 'Not authorized to view this class attendance');
  }

  return ApiResponse.send(res, 200, { attendance: formatAttendance(doc) }, 'Student attendance fetched successfully');
};

// GET /api/v1/student-attendance/my?monthKey=2026-11 - Student only - Own
exports.getMyAttendance = async (req, res, next) => {
  const { monthKey } = req.query;
  const student = await Student.findOne({ userId: req.user.id }).lean();
  if (!student) return next(new ApiError('Student profile not found', 404));

  // FIX: Filter by records.studentId, not current class/section
  // Student ne mid-month class/section change kiya to bhi purani attendance milegi
  const docs = await StudentAttendance.find({
    'records.studentId': student._id,
    date: { $regex: `^${monthKey}` },
  }).lean();

  const summary = calculateMonthlyAttendance(docs, student._id);
  const records = docs.flatMap((doc) => {
    const rec = doc.records.find((r) => String(r.studentId) === String(student._id));
    return rec ? [{ date: doc.date, status: rec.status, reason: rec.reason || '' }] : [];
  });

  return ApiResponse.send(
    res,
    200,
    {
      attendance: {
        monthKey,
        totalDays: summary.totalDays,
        totalPresent: summary.totalPresent,
        totalAbsent: summary.totalAbsent,
        percentage: summary.percentage,
        records,
      },
    },
    'My attendance fetched successfully',
  );
};

// GET /api/v1/student-attendance/summary?studentId=&monthKey= - Admin + Teacher + Student (own)
// Used by Progress Report for attendance %
exports.getAttendanceSummary = async (req, res, next) => {
  const { studentId, monthKey } = req.query;

  if (req.user.role === 'student') {
    const student = await Student.findOne({ userId: req.user.id }).lean();
    if (!student || String(student._id) !== String(studentId)) {
      return next(new ApiError('Not authorized to view other student attendance', 403));
    }
  }

  const student = await Student.findById(studentId).lean();
  if (!student) return next(new ApiError('Student not found', 404));

  // Teacher viewing summary must be assigned to this student's class + section
  if (req.user.role === 'teacher') {
    await assertTeacherAttendanceAccess(req, student.classId, student.sectionId, 'Not authorized to view this student attendance');
  }

  // FIX: Same as my - records.studentId se dhoondo, current class/section se nahi
  const docs = await StudentAttendance.find({
    'records.studentId': studentId,
    date: { $regex: `^${monthKey}` },
  }).lean();

  const summary = calculateMonthlyAttendance(docs, studentId);

  return ApiResponse.send(
    res,
    200,
    {
      attendance: {
        studentId,
        monthKey,
        totalDays: summary.totalDays,
        totalPresent: summary.totalPresent,
        totalAbsent: summary.totalAbsent,
        percentage: summary.percentage,
        absentDays: summary.absentDays,
      },
    },
    'Attendance summary fetched successfully',
  );
};

// NOTE - No DELETE endpoint - Attendance is history, never delete
