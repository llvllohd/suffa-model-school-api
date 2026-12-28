const Student = require('../students/student.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const Teacher = require('../teachers/teacher.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const Lesson = require('../lessons/lesson.model');
const LessonMark = require('../lessonMarks/lessonMark.model');
const Subject = require('../subjects/subject.model');
const Category = require('../categories/category.model');
const {
  roundToTwo,
  getStageConfig,
  getSemesterStages,
  lessonScopeFilter,
  calculateSubjectStages,
} = require('./reportCalculation.helper');

const isClassTeacher = async (teacherId, classId, sectionId) =>
  Teacher.exists({
    _id: teacherId,
    attendanceAssignments: {
      $elemMatch: { classId, sectionId, isClassTeacher: true },
    },
  });

// GET /api/v1/progress-reports/formative?classId=&sectionId=&stage=FA1&academicYear=2026&subjectId?
// Formative Progress Report for the whole class.
// Subject wise, category wise marks converted to out of 10.
exports.getFormativeReport = async (req, res, next) => {
  const { classId, sectionId, stage, subjectId } = req.query;
  const academicYear = Number(req.query.academicYear);
  const { semester, orders } = getStageConfig(stage);

  if (req.user.role === 'teacher') {
    const teacherId = await getTeacherIdFromUser(req.user.id);
    if (subjectId) {
      const [allocation, classTeacher] = await Promise.all([
        SubjectAllocation.exists({
          subjectId,
          classId,
          sectionIds: sectionId,
          semesters: semester,
          mainTeacherId: teacherId,
          isActive: true,
        }),
        isClassTeacher(teacherId, classId, sectionId),
      ]);
      if (!allocation && !classTeacher) {
        return next(new ApiError('Not authorized to view this Subject report', 403));
      }
    } else if (!(await isClassTeacher(teacherId, classId, sectionId))) {
      return next(new ApiError('Only a Class Teacher or Admin can view all Subjects', 403));
    }
  }

  // Only subjects allocated to this class, section and semester.
  const allocationFilter = {
    classId,
    sectionIds: sectionId,
    semesters: semester,
    isActive: true,
  };
  if (subjectId) allocationFilter.subjectId = subjectId;

  const allocations = await SubjectAllocation.find(allocationFilter).select('subjectId').lean();
  const allocatedSubjectIds = [
    ...new Set(allocations.map((allocation) => String(allocation.subjectId))),
  ];
  if (!allocatedSubjectIds.length) {
    return next(new ApiError('No Subjects allocated to this class and section', 404));
  }

  const lessons = await Lesson.find({
    subjectId: { $in: allocatedSubjectIds },
    semester,
    academicYear,
    order: { $in: orders },
    isActive: true,
    ...lessonScopeFilter(classId, sectionId),
  })
    .sort({ subjectId: 1, order: 1 })
    .lean();
  if (!lessons.length) {
    return next(new ApiError(`No Lessons found for ${stage}`, 404));
  }

  const subjectIds = [...new Set(lessons.map((lesson) => String(lesson.subjectId)))];
  const subjects = await Subject.find({ _id: { $in: subjectIds }, isActive: true })
    .select('name displayName code')
    .lean();

  const categoryIds = [
    ...new Set(lessons.flatMap((lesson) => lesson.categories.map((c) => String(c.categoryId)))),
  ];
  const categories = await Category.find({ _id: { $in: categoryIds } })
    .select('name fullForm type')
    .lean();
  const categoryMap = new Map(categories.map((category) => [String(category._id), category]));

  const students = await Student.find({ classId, sectionId })
    .populate({ path: 'userId', select: 'name isActive', options: { withDeleted: true } })
    .lean();
  const activeStudents = students
    .filter((student) => student.userId?.isActive === true)
    .sort((a, b) => a.rollNumber - b.rollNumber);

  const lessonMarks = await LessonMark.find({
    lessonId: { $in: lessons.map((lesson) => lesson._id) },
    studentId: { $in: activeStudents.map((student) => student._id) },
    classId,
    sectionId,
    academicYear,
  }).lean();

  const marksByStudentLesson = new Map(
    lessonMarks.map((mark) => [`${mark.studentId}_${mark.lessonId}`, mark]),
  );

  const reports = activeStudents.map((student) => {
    const subjectReports = subjects
      .map((subject) => {
        const subjectLessons = lessons.filter(
          (lesson) => String(lesson.subjectId) === String(subject._id),
        );
        if (!subjectLessons.length) return null;

        const categoryTotals = new Map();
        subjectLessons.forEach((lesson) => {
          const lessonMark = marksByStudentLesson.get(`${student._id}_${lesson._id}`);
          lesson.categories.forEach((category) => {
            const categoryKey = String(category.categoryId);
            if (!categoryTotals.has(categoryKey)) {
              const categoryDoc = categoryMap.get(categoryKey);
              categoryTotals.set(categoryKey, {
                categoryId: category.categoryId,
                name: categoryDoc?.name || null,
                fullForm: categoryDoc?.fullForm || null,
                type: categoryDoc?.type || null,
                order: category.order,
                obtained: 0,
                max: 0,
                // Marks are required from every lesson that has this category.
                expectedCount: 0,
                marksCount: 0,
              });
            }
            const total = categoryTotals.get(categoryKey);
            total.max += category.maxMarks;
            total.expectedCount += 1;
            total.order = Math.min(total.order, category.order);
            const marks = lessonMark?.categoryMarks?.[categoryKey]?.marks;
            if (marks !== null && marks !== undefined) {
              total.obtained += marks;
              total.marksCount += 1;
            }
          });
        });

        const reportCategories = [...categoryTotals.values()]
          .sort((a, b) => a.order - b.order)
          .map((category) => {
            const isComplete = category.marksCount === category.expectedCount;
            return {
              categoryId: category.categoryId,
              name: category.name,
              fullForm: category.fullForm,
              type: category.type,
              // null means marks are pending.
              // A category that does not apply to this subject is not
              // present in this array at all, frontend shows a dash for it.
              obtainedOutOf10:
                isComplete && category.max > 0
                  ? roundToTwo((category.obtained / category.max) * 10)
                  : null,
              maxOutOf10: 10,
              isComplete,
            };
          });

        return {
          subjectId: subject._id,
          name: subject.name,
          displayName: subject.displayName || subject.name,
          code: subject.code || null,
          lessonsFound: subjectLessons.length,
          categories: reportCategories,
        };
      })
      .filter(Boolean)
      .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));

    return {
      student: {
        _id: student._id,
        rollNumber: student.rollNumber,
        name: student.userId?.name || null,
      },
      subjects: subjectReports,
    };
  });

  return ApiResponse.send(
    res,
    200,
    {
      formativeReport: {
        classId,
        sectionId,
        stage,
        semester,
        academicYear,
        subjectId: subjectId || null,
        reports,
      },
    },
    'Formative progress report fetched successfully',
  );
};

// GET /api/v1/progress-reports/fa-semester?classId=&sectionId=&subjectId=&studentId=&semester=1&academicYear=2026
// Read-only stage calculation for one student and one subject.
// Semester 1 returns FA1, FA2, SA1. Semester 2 returns FA3, FA4, SA2.
exports.getFaSemesterCalculation = async (req, res, next) => {
  const { classId, sectionId, subjectId, studentId } = req.query;
  const semester = Number(req.query.semester);
  const academicYear = Number(req.query.academicYear);

  const student = await Student.findOne({ _id: studentId, classId, sectionId })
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
    const [allocation, classTeacher] = await Promise.all([
      SubjectAllocation.exists({
        subjectId,
        classId,
        sectionIds: sectionId,
        semesters: semester,
        mainTeacherId: teacherId,
        isActive: true,
      }),
      isClassTeacher(teacherId, classId, sectionId),
    ]);
    if (!allocation && !classTeacher) {
      return next(new ApiError('Not authorized to calculate this Subject report', 403));
    }
  }

  const lessons = await Lesson.find({
    subjectId,
    semester,
    academicYear,
    isActive: true,
    ...lessonScopeFilter(classId, sectionId),
  })
    .sort({ order: 1 })
    .lean();
  if (!lessons.length) {
    return next(new ApiError('No Lessons found for this Subject and Semester', 404));
  }

  const lessonMarks = await LessonMark.find({
    lessonId: { $in: lessons.map((lesson) => lesson._id) },
    studentId,
    classId,
    sectionId,
    academicYear,
  }).lean();
  const marksByLessonId = new Map(lessonMarks.map((mark) => [String(mark.lessonId), mark]));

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
        semester,
        academicYear,
        stages: getSemesterStages(semester),
        ...calculateSubjectStages(lessons, marksByLessonId, semester),
      },
    },
    'FA/SA semester calculation fetched successfully',
  );
};
