const PDFDocument = require('pdfkit');
const SemesterReport = require('./semesterReport.model');
const Student = require('../students/student.model');
const Teacher = require('../teachers/teacher.model');
const Subject = require('../subjects/subject.model');
const Lesson = require('../lessons/lesson.model');
const LessonEntry = require('../lessonEntries/lessonEntry.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');

const roundToTwo = (value) => Number(value.toFixed(2));

const calculateGroup = (lessons, entryMap, multiplier) => {
  if (!lessons.length) return null;
  let obtained = 0;
  let max = 0;
  for (const lesson of lessons) {
    const entry = entryMap.get(String(lesson._id));
    if (!entry || entry.total === null || entry.total === undefined) return null;
    obtained += entry.total;
    max += lesson.totalMax;
  }
  if (max <= 0) return null;
  return roundToTwo((obtained / max) * multiplier);
};

const buildSemesterReport = async ({ classId, sectionId, studentId, semester }) => {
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

  const subjects = await Subject.find({ isActive: true })
    .select('name displayName code')
    .sort({ name: 1 })
    .lean();
  const subjectIds = subjects.map((subject) => subject._id);
  const lessons = await Lesson.find({
    subjectId: { $in: subjectIds },
    semester,
    isActive: true,
  })
    .sort({ subjectId: 1, order: 1 })
    .lean();

  const lessonIds = lessons.map((lesson) => lesson._id);
  const entries = await LessonEntry.find({
    studentId,
    lessonId: { $in: lessonIds },
  }).lean();
  const entryMap = new Map(entries.map((entry) => [String(entry.lessonId), entry]));

  const subjectsReport = subjects.map((subject) => {
    const subjectLessons = lessons.filter((lesson) => String(lesson.subjectId) === String(subject._id));
    const fa1 = calculateGroup(
      subjectLessons.filter((lesson) => lesson.order === 1 || lesson.order === 2),
      entryMap,
      10,
    );
    const fa2 = calculateGroup(
      subjectLessons.filter((lesson) => lesson.order === 3 || lesson.order === 4),
      entryMap,
      10,
    );
    const sa1 = calculateGroup(
      subjectLessons.filter((lesson) => lesson.order === 5 || lesson.order === 6),
      entryMap,
      30,
    );
    const aggregate = fa1 === null || fa2 === null || sa1 === null
      ? null
      : roundToTwo(fa1 + fa2 + sa1);

    return {
      subjectId: subject._id,
      name: subject.name,
      displayName: subject.displayName || subject.name,
      code: subject.code || null,
      FA1: fa1,
      FA2: fa2,
      SA1: sa1,
      Aggregate: aggregate,
    };
  });

  const totalObtained = roundToTwo(
    subjectsReport.reduce((sum, subject) => sum + (subject.Aggregate === null ? 0 : subject.Aggregate), 0),
  );
  const totalMax = subjectsReport.length * 50;
  const percentage = totalMax > 0 ? roundToTwo((totalObtained / totalMax) * 100) : 0;
  const saved = await SemesterReport.findOne({ studentId, semester }).lean();

  return {
    student: {
      _id: student._id,
      name: student.userId?.name || null,
      rollNumber: student.rollNumber,
      admissionNumber: student.admissionNumber || null,
    },
    class: student.classId ? { _id: student.classId._id, name: student.classId.name } : null,
    section: student.sectionId ? { _id: student.sectionId._id, name: student.sectionId.name } : null,
    semester,
    subjects: subjectsReport,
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
    const { classId, sectionId, studentId, semester } = req.query;
    await assertClassTeacherOrAdmin(req, classId, sectionId);
    const report = await buildSemesterReport({
      classId,
      sectionId,
      studentId,
      semester: Number(semester),
    });
    return ApiResponse.send(res, 200, { semesterReport: report }, 'Semester report fetched successfully');
  } catch (err) {
    return next(err);
  }
};

exports.saveSemesterReport = async (req, res, next) => {
  try {
    const { studentId, classId, sectionId, semester, remarks, achievements, status } = req.body;
    await assertClassTeacherOrAdmin(req, classId, sectionId);

    const student = await Student.findOne({ _id: studentId, classId, sectionId })
      .populate('userId', 'isActive')
      .lean();
    if (!student || !student.userId?.isActive) {
      return next(new ApiError('Active student not found in this class and section', 404));
    }

    const saved = await SemesterReport.findOneAndUpdate(
      { studentId, semester: Number(semester) },
      {
        $set: {
          studentId,
          classId,
          sectionId,
          semester: Number(semester),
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
      { semesterReport: { remarks: saved.remarks, achievements: saved.achievements, status: saved.status } },
      'Semester report saved successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.getSemesterReportPdf = async (req, res, next) => {
  try {
    const { classId, sectionId, studentId, semester } = req.query;
    await assertClassTeacherOrAdmin(req, classId, sectionId);
    const report = await buildSemesterReport({
      classId,
      sectionId,
      studentId,
      semester: Number(semester),
    });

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
    doc.fontSize(14).text(`Semester ${report.semester} Report`, { align: 'center' });
    doc.moveDown();
    doc.fontSize(11).text(`Student Name: ${report.student.name || '-'}`);
    doc.text(`Class: ${report.class?.name || '-'}`);
    doc.text(`Section: ${report.section?.name || '-'}`);
    doc.text(`Roll Number: ${report.student.rollNumber}`);
    doc.text(`Date: ${new Date().toISOString().slice(0, 10)}`);
    doc.moveDown();

    const tableTop = doc.y;
    const cols = [40, 260, 330, 400, 470];
    doc.fontSize(10)
      .text('Subject', cols[0], tableTop)
      .text('FA1', cols[1], tableTop)
      .text('FA2', cols[2], tableTop)
      .text('SA1', cols[3], tableTop)
      .text('Aggregate', cols[4], tableTop);
    doc.moveTo(40, tableTop + 16).lineTo(555, tableTop + 16).stroke();

    let y = tableTop + 25;
    report.subjects.forEach((subject) => {
      doc.text(subject.displayName, cols[0], y, { width: 210 });
      doc.text(subject.FA1 === null ? '-' : String(subject.FA1), cols[1], y);
      doc.text(subject.FA2 === null ? '-' : String(subject.FA2), cols[2], y);
      doc.text(subject.SA1 === null ? '-' : String(subject.SA1), cols[3], y);
      doc.text(subject.Aggregate === null ? '-' : String(subject.Aggregate), cols[4], y);
      y += 22;
    });

    doc.moveDown();
    doc.text(`Total: ${report.total.obtained} / ${report.total.max}`);
    doc.text(`Percentage: ${report.total.percentage}%`);
    doc.moveDown();
    doc.text(`Remarks: ${report.remarks || '-'}`);
    doc.moveDown();
    doc.text(`Achievements: ${report.achievements || '-'}`);
    doc.moveDown(2);
    doc.text('Teacher Sign: ____________________', 40, doc.y);
    doc.text('Admin / Principal Sign: ____________________', 300, doc.y);
    doc.end();
  } catch (err) {
    return next(err);
  }
};
