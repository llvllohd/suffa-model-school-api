const PDFDocument = require('pdfkit');
const SemesterReport = require('./semesterReport.model');
const Student = require('../students/student.model');
const Teacher = require('../teachers/teacher.model');
const Subject = require('../subjects/subject.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const Lesson = require('../lessons/lesson.model');
const LessonMark = require('../lessonMarks/lessonMark.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const {
  roundToTwo,
  getSemesterStages,
  getAssessmentTitle,
  lessonScopeFilter,
  calculateSubjectStages,
} = require('../progressReports/reportCalculation.helper');

const buildSemesterReport = async ({ classId, sectionId, studentId, semester, academicYear }) => {
  const student = await Student.findOne({ _id: studentId, classId, sectionId })
    .populate({
      path: 'userId',
      select: 'name isActive',
      options: { withDeleted: true },
    })
    .populate({ path: 'classId', select: 'name', options: { withDeleted: true } })
    .populate({ path: 'sectionId', select: 'name', options: { withDeleted: true } })
    .lean();
  if (!student || !student.userId?.isActive) {
    throw new ApiError('Active student not found in this class and section', 404);
  }

  // Only subjects allocated to this class, section and semester.
  // With 8 allocated subjects the total max becomes 400.
  const allocations = await SubjectAllocation.find({
    classId,
    sectionIds: sectionId,
    semesters: semester,
    isActive: true,
  })
    .select('subjectId')
    .lean();
  const allocatedSubjectIds = [
    ...new Set(allocations.map((allocation) => String(allocation.subjectId))),
  ];

  const subjects = await Subject.find({ _id: { $in: allocatedSubjectIds }, isActive: true })
    .select('name displayName code')
    .sort({ name: 1 })
    .lean();

  const lessons = await Lesson.find({
    subjectId: { $in: subjects.map((subject) => subject._id) },
    semester,
    academicYear,
    isActive: true,
    ...lessonScopeFilter(classId, sectionId),
  })
    .sort({ subjectId: 1, order: 1 })
    .lean();

  const lessonMarks = await LessonMark.find({
    studentId,
    lessonId: { $in: lessons.map((lesson) => lesson._id) },
    classId,
    sectionId,
    academicYear,
  }).lean();
  const marksByLessonId = new Map(lessonMarks.map((mark) => [String(mark.lessonId), mark]));

  const subjectsReport = subjects.map((subject) => {
    const subjectLessons = lessons.filter(
      (lesson) => String(lesson.subjectId) === String(subject._id),
    );
    return {
      subjectId: subject._id,
      name: subject.name,
      displayName: subject.displayName || subject.name,
      code: subject.code || null,
      ...calculateSubjectStages(subjectLessons, marksByLessonId, semester),
    };
  });

  const isComplete =
    subjectsReport.length > 0 && subjectsReport.every((subject) => subject.isComplete);
  const totalMax = subjectsReport.length * 50;
  // No total or percentage for an incomplete report.
  const totalObtained = isComplete
    ? roundToTwo(subjectsReport.reduce((sum, subject) => sum + subject.Aggregate, 0))
    : null;
  const percentage =
    isComplete && totalMax > 0 ? roundToTwo((totalObtained / totalMax) * 100) : null;

  const saved = await SemesterReport.findOne({ studentId, semester, academicYear }).lean();

  return {
    student: {
      _id: student._id,
      name: student.userId?.name || null,
      rollNumber: student.rollNumber,
      admissionNumber: student.admissionNumber || null,
    },
    class: student.classId ? { _id: student.classId._id, name: student.classId.name } : null,
    section: student.sectionId
      ? { _id: student.sectionId._id, name: student.sectionId.name }
      : null,
    semester,
    academicYear,
    title: getAssessmentTitle(semester),
    stages: getSemesterStages(semester),
    subjects: subjectsReport,
    isComplete,
    total: {
      obtained: totalObtained,
      max: totalMax,
      percentage,
    },
    remarks: saved?.remarks || '',
    achievements: saved?.achievements || '',
    status: saved?.status || 'draft',
  };
};

const assertClassTeacherOrAdmin = async (req, classId, sectionId) => {
  if (req.user.role === 'admin') return;
  const teacherId = await getTeacherIdFromUser(req.user.id);
  const isClassTeacher = await Teacher.exists({
    _id: teacherId,
    attendanceAssignments: {
      $elemMatch: { classId, sectionId, isClassTeacher: true },
    },
  });
  if (!isClassTeacher) {
    throw new ApiError('Only a Class Teacher or Admin can access the full Semester Report', 403);
  }
};

exports.getSemesterReport = async (req, res, next) => {
  try {
    const { classId, sectionId, studentId, semester, academicYear } = req.query;
    await assertClassTeacherOrAdmin(req, classId, sectionId);
    const report = await buildSemesterReport({
      classId,
      sectionId,
      studentId,
      semester: Number(semester),
      academicYear: Number(academicYear),
    });
    return ApiResponse.send(
      res,
      200,
      { semesterReport: report },
      'Semester report fetched successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.saveSemesterReport = async (req, res, next) => {
  try {
    const { studentId, classId, sectionId, semester, academicYear, remarks, achievements, status } =
      req.body;
    await assertClassTeacherOrAdmin(req, classId, sectionId);

    const student = await Student.findOne({ _id: studentId, classId, sectionId })
      .populate('userId', 'isActive')
      .lean();
    if (!student || !student.userId?.isActive) {
      return next(new ApiError('Active student not found in this class and section', 404));
    }

    const saved = await SemesterReport.findOneAndUpdate(
      { studentId, semester: Number(semester), academicYear: Number(academicYear) },
      {
        $set: {
          studentId,
          classId,
          sectionId,
          semester: Number(semester),
          academicYear: Number(academicYear),
          remarks,
          achievements,
          status: status || 'draft',
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    ).lean();

    return ApiResponse.send(
      res,
      200,
      {
        semesterReport: {
          remarks: saved.remarks,
          achievements: saved.achievements,
          status: saved.status,
        },
      },
      'Semester report saved successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.getSemesterReportPdf = async (req, res, next) => {
  try {
    const { classId, sectionId, studentId, semester, academicYear } = req.query;
    await assertClassTeacherOrAdmin(req, classId, sectionId);
    const report = await buildSemesterReport({
      classId,
      sectionId,
      studentId,
      semester: Number(semester),
      academicYear: Number(academicYear),
    });
    const [faFirst, faSecond, sa] = report.stages;

    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => {
      const pdf = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="semester-report-${report.student.rollNumber}-sem-${report.semester}.pdf"`,
      );
      res.status(200).send(pdf);
    });

    doc.fontSize(18).text('SUFFAH MODEL SCHOOL', { align: 'center' });
    doc.moveDown(0.4);
    doc.fontSize(14).text(report.title, { align: 'center' });
    doc.moveDown();
    doc.fontSize(11).text(`Student Name: ${report.student.name || '-'}`);
    doc.text(`Class: ${report.class?.name || '-'}`);
    doc.text(`Section: ${report.section?.name || '-'}`);
    doc.text(`Roll Number: ${report.student.rollNumber}`);
    doc.text(`Date: ${new Date().toISOString().slice(0, 10)}`);
    doc.moveDown();

    const tableTop = doc.y;
    const cols = [40, 260, 330, 400, 470];
    doc
      .fontSize(10)
      .text('Subject', cols[0], tableTop)
      .text(faFirst, cols[1], tableTop)
      .text(faSecond, cols[2], tableTop)
      .text(sa, cols[3], tableTop)
      .text('Aggregate', cols[4], tableTop);
    doc
      .moveTo(40, tableTop + 16)
      .lineTo(555, tableTop + 16)
      .stroke();

    let y = tableTop + 25;
    report.subjects.forEach((subject) => {
      const show = (value) => (value === null || value === undefined ? '-' : String(value));
      doc.text(subject.displayName, cols[0], y, { width: 210 });
      doc.text(show(subject[faFirst]), cols[1], y);
      doc.text(show(subject[faSecond]), cols[2], y);
      doc.text(show(subject[sa]), cols[3], y);
      doc.text(show(subject.Aggregate), cols[4], y);
      y += 22;
    });

    doc.y = y + 10;
    doc.text(
      report.isComplete
        ? `Total: ${report.total.obtained} / ${report.total.max}`
        : 'Total: Incomplete',
      40,
      doc.y,
    );
    doc.text(
      `Percentage: ${report.total.percentage === null ? '-' : `${report.total.percentage}%`}`,
    );
    doc.moveDown();
    doc.text(`Remarks: ${report.remarks || '-'}`);
    doc.moveDown();
    doc.text(`Achievements: ${report.achievements || '-'}`);
    doc.moveDown(2);
    const signY = doc.y;
    doc.text('Teacher Sign: ____________________', 40, signY);
    doc.text('Admin / Principal Sign: ____________________', 300, signY);
    doc.end();
  } catch (err) {
    return next(err);
  }
};
