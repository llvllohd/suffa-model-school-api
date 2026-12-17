const MarkSheet = require('../markSheets/markSheet.model');
const Student = require('../students/student.model');
const SubjectAssignment = require('../subjectAssignments/subjectAssignment.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { buildProgressReport, populateForReport } = require('./progressReport.helper');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const Teacher = require('../teachers/teacher.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const Lesson = require('../lessons/lesson.model');
const LessonEntry = require('../lessonEntries/lessonEntry.model');
const Subject = require('../subjects/subject.model');
const StudentAttendance = require('../studentAttendance/studentAttendance.model');
const { calculateMonthlyAttendance } = require('../studentAttendance/studentAttendance.helper');

// Teacher can view report only if they teach at least 1 subject to this student
// Checks: mainTeacher OR shared teacher (with valid share) on any assignment for this student + month
const checkTeacherCanViewStudent = async (req, studentId, monthKey) => {
  const teacherId = await getTeacherIdFromUser(req.user.id);
  const sheets = await MarkSheet.find({ studentId, monthKey }).select('assignmentId').lean();
  if (!sheets.length) return false;

  const assignmentIds = sheets.map((s) => s.assignmentId);
  // Shared teacher with expired share cannot view the report
  const count = await SubjectAssignment.countDocuments({
    _id: { $in: assignmentIds },
    isActive: true,
    $or: [
      { mainTeacherId: teacherId },
      {
        sharedToTeacherId: teacherId,
        $or: [{ sharedUntil: { $exists: false } }, { sharedUntil: null }, { sharedUntil: { $gte: new Date() } }],
      },
    ],
  });
  return count > 0;
};

// GET /api/v1/progress-reports?studentId=...&monthKey=2026-11
// Admin: any student, Teacher: only own students, Student: only own report
exports.getProgressReport = async (req, res, next) => {
  const { studentId, monthKey } = req.query;

  // Student can only view their own report
  if (req.user.role === 'student') {
    const student = await Student.findOne({ userId: req.user.id }).lean();
    if (!student) return next(new ApiError('Student profile not found', 404));
    if (String(student._id) !== String(studentId)) {
      return next(new ApiError('Not authorized to view other student report', 403));
    }
  }

  if (req.user.role === 'teacher') {
    const allowed = await checkTeacherCanViewStudent(req, studentId, monthKey);
    if (!allowed) return next(new ApiError('Not authorized to view this student report', 403));
  }

  const sheets = await populateForReport(MarkSheet.find({ studentId, monthKey })).lean();
  if (!sheets.length) return next(new ApiError('No marks found for this month', 404));

  const report = buildProgressReport(sheets);
  return ApiResponse.send(res, 200, { progressReport: report }, 'Progress report fetched successfully');
};

// GET /api/v1/progress-reports/class?classId=...&sectionId=...&monthKey=2026-11
// Admin: any class, Teacher: only if they entered marks in that class + section + month
exports.getClassProgressReports = async (req, res, next) => {
  const { classId, sectionId, monthKey } = req.query;
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;

  if (req.user.role === 'student') {
    return next(new ApiError('Students cannot view class reports', 403));
  }

  // Teacher authorization: must have entered at least one MarkSheet
  // in this class + section + month. Checking any assignment would allow
  // a teacher to view reports for classes they do not teach.
  if (req.user.role === 'teacher') {
    const teacherId = await getTeacherIdFromUser(req.user.id);
    const anySheet = await MarkSheet.exists({
      classId,
      sectionId,
      monthKey,
      enteredByTeacherId: teacherId,
    });
    if (!anySheet) {
      return next(new ApiError('Not authorized to view this class report', 403));
    }
  }

  const distinctStudents = await MarkSheet.distinct('studentId', { classId, sectionId, monthKey });
  if (!distinctStudents.length) {
    return next(new ApiError('No marks found for this class and month', 404));
  }

  // Fetch all sheets in a single query to avoid N+1 queries
  // FIX: Filter by classId + sectionId - otherwise a student who changed class/section
  // mid-month would get old class sheets mixed into this class report
  const allSheets = await populateForReport(MarkSheet.find({ studentId: { $in: distinctStudents }, classId, sectionId, monthKey })).lean();

  // Group sheets by studentId in memory
  const grouped = new Map();
  allSheets.forEach((sheet) => {
    const key = String(sheet.studentId?._id || sheet.studentId);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(sheet);
  });

  // Build reports for all students first, then assign ranks, then paginate
  // Ranking must use the full class, otherwise pagination would break ranks
  const allReports = [];
  grouped.forEach((sheets) => {
    const report = buildProgressReport(sheets);
    if (report) allReports.push(report);
  });

  // Rank by overall percentage - Topper gets Rank 1
  // Tie handling: Same percentage gets same rank
  allReports.sort((a, b) => b.overall.percentage - a.overall.percentage);
  let currentRank = 1;
  allReports.forEach((report, i) => {
    if (i > 0 && report.overall.percentage < allReports[i - 1].overall.percentage) {
      currentRank = i + 1;
    }
    report.rank = currentRank;
  });

  // Paginate after ranking so ranks stay correct across pages
  const total = allReports.length;
  const pages = Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const paginated = allReports.slice(start, start + limit);

  return ApiResponse.send(
    res,
    200,
    {
      progressReports: paginated,
      pagination: {
        total,
        page,
        pages,
        limit,
        hasNextPage: page < pages,
        hasPrevPage: page > 1,
      },
    },
    'Class progress reports fetched successfully',
  );
};

// GET /api/v1/progress-reports/lesson-monthly?classId=&sectionId=&month=YYYY-MM&subjectId?
// New Lesson-based report - existing MarkSheet progress report endpoints remain unchanged.
exports.getLessonMonthlyReport = async (req, res, next) => {
  const { classId, sectionId, month, subjectId } = req.query;
  const monthNumber = Number(month.slice(5, 7));
  const semester = monthNumber <= 6 ? 1 : 2;

  if (req.user.role === 'teacher') {
    const teacherId = await getTeacherIdFromUser(req.user.id);
    if (subjectId) {
      const allocation = await SubjectAllocation.exists({
        subjectId,
        classId,
        sectionIds: sectionId,
        semesters: semester,
        mainTeacherId: teacherId,
        isActive: true,
      });
      if (!allocation) {
        return next(new ApiError('Not authorized to view this Subject report', 403));
      }
    } else {
      const classTeacher = await Teacher.exists({
        _id: teacherId,
        attendanceAssignments: {
          $elemMatch: { classId, sectionId, isClassTeacher: true },
        },
      });
      if (!classTeacher) {
        return next(new ApiError('Only a Class Teacher or Admin can view all Subjects', 403));
      }
    }
  }

  const lessonFilter = { isActive: true, semester };
  if (subjectId) lessonFilter.subjectId = subjectId;
  const lessons = await Lesson.find(lessonFilter)
    .sort({ subjectId: 1, order: 1 })
    .lean();

  if (!lessons.length) {
    return next(new ApiError('No Lessons found for this month semester', 404));
  }

  const subjectIds = [...new Set(lessons.map((lesson) => String(lesson.subjectId)))];
  const subjects = await Subject.find({ _id: { $in: subjectIds }, isActive: true })
    .select('name displayName code')
    .lean();
  const subjectMap = new Map(subjects.map((subject) => [String(subject._id), subject]));

  const students = await Student.find({ classId, sectionId })
    .populate({
      path: 'userId',
      select: 'name isActive',
      options: { withDeleted: true },
    })
    .lean();
  const activeStudents = students
    .filter((student) => student.userId?.isActive === true)
    .sort((a, b) => a.rollNumber - b.rollNumber);

  const lessonIds = lessons.map((lesson) => lesson._id);
  const studentIds = activeStudents.map((student) => student._id);
  const [entries, attendanceDocs] = await Promise.all([
    LessonEntry.find({
      lessonId: { $in: lessonIds },
      studentId: { $in: studentIds },
      classId,
      sectionId,
    }).lean(),
    StudentAttendance.find({
      classId,
      sectionId,
      date: { $regex: `^${month}` },
      'records.studentId': { $in: studentIds },
    }).lean(),
  ]);

  const entriesByStudent = new Map();
  entries.forEach((entry) => {
    const key = String(entry.studentId);
    if (!entriesByStudent.has(key)) entriesByStudent.set(key, []);
    entriesByStudent.get(key).push(entry);
  });

  const reports = activeStudents.map((student) => {
    const studentKey = String(student._id);
    const studentEntries = entriesByStudent.get(studentKey) || [];
    const subjectReports = [];

    subjects.forEach((subject) => {
      const subjectKey = String(subject._id);
      const subjectLessons = lessons.filter((lesson) => String(lesson.subjectId) === subjectKey);
      if (!subjectLessons.length) return;

      const categoryTotals = new Map();
      subjectLessons.forEach((lesson) => {
        const lessonEntry = studentEntries.find((entry) => String(entry.lessonId) === String(lesson._id));
        lesson.categories.forEach((category) => {
          const categoryKey = String(category.categoryId);
          if (!categoryTotals.has(categoryKey)) {
            categoryTotals.set(categoryKey, {
              categoryId: category.categoryId,
              name: category.name,
              type: category.type,
              obtained: 0,
              max: 0,
              hasMarks: false,
            });
          }
          const categoryTotal = categoryTotals.get(categoryKey);
          categoryTotal.max += category.maxMarks;
          const marks = lessonEntry?.entries?.[categoryKey]?.marks;
          if (marks !== null && marks !== undefined) {
            categoryTotal.obtained += marks;
            categoryTotal.hasMarks = true;
          }
        });
      });

      const categories = [...categoryTotals.values()].map((category) => ({
        categoryId: category.categoryId,
        name: category.name,
        type: category.type,
        obtainedOutOf10: category.hasMarks && category.max > 0
          ? Number(((category.obtained / category.max) * 10).toFixed(2))
          : null,
        maxOutOf10: 10,
      }));

      subjectReports.push({
        subjectId: subject._id,
        name: subject.name,
        displayName: subject.displayName || subject.name,
        code: subject.code || null,
        categories,
      });
    });

    subjectReports.sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));

    return {
      student: {
        _id: student._id,
        rollNumber: student.rollNumber,
        name: student.userId?.name || null,
      },
      subjects: subjectReports,
      attendance: calculateMonthlyAttendance(attendanceDocs, student._id),
    };
  });

  return ApiResponse.send(
    res,
    200,
    {
      lessonMonthlyReport: {
        classId,
        sectionId,
        month,
        semester,
        subjectId: subjectId || null,
        reports,
      },
    },
    'Lesson monthly report fetched successfully',
  );
};

const roundToTwo = (value) => Number(value.toFixed(2));

const calculateLessonGroup = (lessons, entriesByLessonId, multiplier) => {
  if (!lessons.length) return null;

  let lessonTotal = 0;
  let lessonMax = 0;
  for (const lesson of lessons) {
    const entry = entriesByLessonId.get(String(lesson._id));
    if (!entry || entry.total === null || entry.total === undefined) return null;
    if (lesson.totalMax <= 0) return null;
    lessonTotal += entry.total;
    lessonMax += lesson.totalMax;
  }

  if (lessonMax <= 0) return null;
  return roundToTwo((lessonTotal / lessonMax) * multiplier);
};

// GET /api/v1/progress-reports/fa-semester
// Read-only FA1, FA2, SA1 and aggregate calculation for one student and subject.
exports.getFaSemesterCalculation = async (req, res, next) => {
  const { classId, sectionId, subjectId, studentId, semester } = req.query;
  const semesterNumber = Number(semester);

  const student = await Student.findOne({
    _id: studentId,
    classId,
    sectionId,
  })
    .populate('userId', 'name isActive')
    .lean();
  if (!student || !student.userId?.isActive) {
    return next(new ApiError('Active student not found in this class and section', 404));
  }

  const subject = await Subject.findOne({ _id: subjectId, isActive: true })
    .select('name displayName code')
    .lean();
  if (!subject) return next(new ApiError('Subject not found or inactive', 404));

  if (req.user.role === 'teacher') {
    const teacherId = await getTeacherIdFromUser(req.user.id);
    const [subjectAllocation, classTeacher] = await Promise.all([
      SubjectAllocation.exists({
        subjectId,
        classId,
        sectionIds: sectionId,
        semesters: semesterNumber,
        mainTeacherId: teacherId,
        isActive: true,
      }),
      Teacher.exists({
        _id: teacherId,
        attendanceAssignments: {
          $elemMatch: { classId, sectionId, isClassTeacher: true },
        },
      }),
    ]);
    if (!subjectAllocation && !classTeacher) {
      return next(new ApiError('Not authorized to calculate this Subject report', 403));
    }
  }

  const lessons = await Lesson.find({
    subjectId,
    semester: semesterNumber,
    isActive: true,
  })
    .sort({ order: 1 })
    .lean();

  if (!lessons.length) {
    return next(new ApiError('No Lessons found for this Subject and Semester', 404));
  }

  const lessonIds = lessons.map((lesson) => lesson._id);
  const entries = await LessonEntry.find({
    lessonId: { $in: lessonIds },
    studentId,
  }).lean();
  const entriesByLessonId = new Map(
    entries.map((entry) => [String(entry.lessonId), entry]),
  );

  const fa1 = calculateLessonGroup(
    lessons.filter((lesson) => lesson.order === 1 || lesson.order === 2),
    entriesByLessonId,
    10,
  );
  const fa2 = calculateLessonGroup(
    lessons.filter((lesson) => lesson.order === 3 || lesson.order === 4),
    entriesByLessonId,
    10,
  );
  const sa1 = calculateLessonGroup(
    lessons.filter((lesson) => lesson.order === 5 || lesson.order === 6),
    entriesByLessonId,
    30,
  );

  const aggregate = fa1 === null || fa2 === null || sa1 === null
    ? null
    : roundToTwo(fa1 + fa2 + sa1);

  return ApiResponse.send(
    res,
    200,
    {
      faSemester: {
        studentId,
        classId,
        sectionId,
        subject: {
          _id: subject._id,
          name: subject.name,
          displayName: subject.displayName || subject.name,
          code: subject.code || null,
        },
        semester: semesterNumber,
        FA1: fa1,
        FA2: fa2,
        SA1: sa1,
        Aggregate: aggregate,
        maxAggregate: 50,
      },
    },
    'FA/SA semester calculation fetched successfully',
  );
};
