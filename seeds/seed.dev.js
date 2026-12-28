require('module-alias/register');
require('dotenv').config();
const mongoose = require('mongoose');

const User = require('../src/modules/users/user.model');
const Teacher = require('../src/modules/teachers/teacher.model');
const Student = require('../src/modules/students/student.model');
const Category = require('../src/modules/categories/category.model');
const Subject = require('../src/modules/subjects/subject.model');
const Class = require('../src/modules/classes/class.model');
const Section = require('../src/modules/sections/section.model');
const SubjectAllocation = require('../src/modules/subjectAllocations/subjectAllocation.model');
const StudentAttendance = require('../src/modules/studentAttendance/studentAttendance.model');
const TeacherAttendance = require('../src/modules/teacherAttendance/teacherAttendance.model');
const Lesson = require('../src/modules/lessons/lesson.model');
const LessonMark = require('../src/modules/lessonMarks/lessonMark.model');
const SemesterReport = require('../src/modules/semesterReports/semesterReport.model');

// Safety guard: this seed wipes the whole database, so it must never
// run against production. It only runs when the database name contains
// dev or test, or when the host is local.
const assertDevDatabase = () => {
  const dbName = mongoose.connection.name || '';
  const host = mongoose.connection.host || '';
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  const isDevName = /dev|test/i.test(dbName);

  if (process.env.NODE_ENV === 'production' || (!isLocalHost && !isDevName)) {
    throw new Error(
      `Seed blocked for safety. Database "${dbName}" on host "${host}" does not look like a dev database. ` +
        'Use a database name containing dev or test, for example suffa_dev.',
    );
  }
  console.log(`Safety check passed: database "${dbName}"`);
};

const seedDev = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('DB Connected - DEV');
    assertDevDatabase();

    // DEV ONLY: clear every seedable and dependent collection before re-seeding.
    // Raw collection delete - soft-delete plugin query scope would hide deleted
    // records from deleteMany, leaving them behind on every re-seed.
    const modelsToWipe = [
      SemesterReport,
      LessonMark,
      Lesson,
      StudentAttendance,
      TeacherAttendance,
      SubjectAllocation,
      Student,
      Teacher,
      User,
      Category,
      Subject,
      Section,
      Class,
    ];
    for (const Model of modelsToWipe) {
      await Model.collection.deleteMany({});
    }
    console.log('All Data Wiped - DEV');

    const admin = await User.create({
      name: 'Admin',
      email: 'admin@suffa.com',
      phone: '9988776655',
      password: 'Admin@123',
      role: 'admin',
    });
    console.log('Admin: 9988776655 / Admin@123');

    const words = await Category.create({ name: 'Words', fullForm: 'Words', type: 'marks' });
    const reading = await Category.create({ name: 'Reading', fullForm: 'Reading', type: 'time' });
    const writing = await Category.create({ name: 'Writing', fullForm: 'Writing', type: 'marks' });

    const english = await Subject.create({
      name: 'English',
      displayName: 'English',
      code: 'ENG',
      defaultCategories: [
        { categoryId: words._id, maxMarks: 20, order: 1 },
        { categoryId: reading._id, maxMarks: 40, order: 2 },
        { categoryId: writing._id, maxMarks: 40, order: 3 },
      ],
    });
    const maths = await Subject.create({
      name: 'Maths',
      displayName: 'Mathematics',
      code: 'MATH',
      defaultCategories: [
        { categoryId: words._id, maxMarks: 20, order: 1 },
        { categoryId: writing._id, maxMarks: 80, order: 2 },
      ],
    });

    const academicYear = new Date().getFullYear();
    const seededLessons = [];
    for (const [subject, categoryConfigs] of [
      [
        english,
        [
          {
            categoryId: reading._id,
            maxMarks: 10,
            order: 1,
            timeGuide: [
              { marks: 10, maxTime: '0:40' },
              { marks: 9, maxTime: '0:50' },
            ],
          },
          { categoryId: words._id, maxMarks: 20, order: 2, timeGuide: [] },
          { categoryId: writing._id, maxMarks: 15, order: 3, timeGuide: [] },
        ],
      ],
      [
        maths,
        [
          { categoryId: words._id, maxMarks: 20, order: 1, timeGuide: [] },
          { categoryId: writing._id, maxMarks: 25, order: 2, timeGuide: [] },
        ],
      ],
    ]) {
      for (const semester of [1, 2]) {
        for (let order = 1; order <= 6; order++) {
          const lesson = await Lesson.create({
            subjectId: subject._id,
            name: `${subject.name} Lesson ${order}`,
            shortName: `Lesson ${order}`,
            order,
            semester,
            // Sem 1: Jan-Jun, Sem 2: Jul-Dec, one Lesson per month
            calendarMonth: semester === 1 ? order : order + 6,
            academicYear,
            // Empty classIds and sectionIds means the lesson applies
            // to all classes and all sections.
            classIds: [],
            sectionIds: [],
            categories: categoryConfigs,
            totalMax: categoryConfigs.reduce((sum, category) => sum + category.maxMarks, 0),
          });
          seededLessons.push(lesson);
        }
      }
    }
    console.log('Categories + Subjects + Demo Lessons');

    const seededClassSections = [];
    let class1 = null;
    let class1SectionA = null;
    for (const className of ['Class 1', 'Class 2', 'Class 3']) {
      const cls = await Class.create({ name: className });
      const sectionA = await Section.create({ classId: cls._id, name: 'A' });
      const sectionB = await Section.create({ classId: cls._id, name: 'B' });
      if (className === 'Class 1') {
        class1 = cls;
        class1SectionA = sectionA;
      }
      seededClassSections.push(
        { classId: cls._id, sectionId: sectionA._id, isClassTeacher: className === 'Class 1' },
        { classId: cls._id, sectionId: sectionB._id, isClassTeacher: false },
      );
    }
    console.log('Classes + Sections');

    const teacherUser = await User.create({
      name: 'Ms. Aisha',
      email: 'aisha@suffa.com',
      phone: '8888888888',
      password: 'Teacher@123',
      role: 'teacher',
    });
    const teacher = await Teacher.create({
      userId: teacherUser._id,
      qualification: 'B.Ed',
      gender: 'Female',
      address: 'Suffah Model School',
      attendanceAssignments: seededClassSections,
    });
    console.log('Demo Teacher: 8888888888 / Teacher@123');

    // Teacher can enter Lesson marks for English + Maths in Class 1-A, both semesters
    for (const subject of [english, maths]) {
      await SubjectAllocation.create({
        subjectId: subject._id,
        classId: class1._id,
        sectionIds: [class1SectionA._id],
        semesters: [1, 2],
        mainTeacherId: teacher._id,
      });
    }
    console.log('Subject Allocations: English + Maths -> Class 1-A');

    // Demo students in Class 1-A, for marks entry and report testing
    const demoStudents = [
      { name: 'Ahmed Khan', gender: 'Male' },
      { name: 'Fatima Noor', gender: 'Female' },
      { name: 'Bilal Ahmed', gender: 'Male' },
      { name: 'Maryam Ali', gender: 'Female' },
      { name: 'Yusuf Sheikh', gender: 'Male' },
    ];
    const seededStudents = [];
    for (const [index, demoStudent] of demoStudents.entries()) {
      const rollNumber = index + 1;
      const studentUser = await User.create({
        name: demoStudent.name,
        email: `student${rollNumber}@suffa.com`,
        phone: `777777770${rollNumber}`,
        password: 'Student@123',
        role: 'student',
      });
      const student = await Student.create({
        userId: studentUser._id,
        classId: class1._id,
        sectionId: class1SectionA._id,
        rollNumber,
        admissionNumber: `ADM${String(rollNumber).padStart(3, '0')}`,
        gender: demoStudent.gender,
        guardianName: 'Demo Guardian',
        guardianPhone: `666666660${rollNumber}`,
      });
      seededStudents.push(student);
    }
    console.log('Demo Students: 5 in Class 1-A (7777777701-05 / Student@123)');

    // Demo lesson marks for every student, both subjects, both semesters.
    // Each student gets a slightly different percentage per lesson so
    // FA1, FA2, SA1, FA3, FA4, SA2 all show different values.
    // The last student has no marks for semester 2 order 6, so SA2,
    // Aggregate, total and percentage stay null for incomplete testing.
    // Reading is a time category, so its marks also carry time and date.
    const readingTimeByMarks = {
      10: '0:40',
      9: '0:50',
      8: '1:00',
      7: '1:10',
      6: '1:20',
      5: '1:30',
    };
    let marksCount = 0;
    for (const [studentIndex, student] of seededStudents.entries()) {
      const isLastStudent = studentIndex === seededStudents.length - 1;
      for (const lesson of seededLessons) {
        if (isLastStudent && lesson.semester === 2 && lesson.order === 6) continue;

        const percent = Math.min(95, 65 + studentIndex * 6 + lesson.order * 2);
        const categoryMarks = {};
        let total = 0;
        for (const category of lesson.categories) {
          const marks = Math.round((category.maxMarks * percent) / 100);
          const categoryMark = { marks };
          if (String(category.categoryId) === String(reading._id)) {
            categoryMark.time = readingTimeByMarks[marks] || '1:40';
            const month = String(lesson.calendarMonth).padStart(2, '0');
            categoryMark.date = `${academicYear}-${month}-15`;
          }
          categoryMarks[String(category.categoryId)] = categoryMark;
          total += marks;
        }

        await LessonMark.create({
          studentId: student._id,
          classId: class1._id,
          sectionId: class1SectionA._id,
          subjectId: lesson.subjectId,
          lessonId: lesson._id,
          semester: lesson.semester,
          academicYear,
          categoryMarks,
          total,
          status: 'done',
          updatedBy: admin._id,
        });
        marksCount += 1;
      }
    }
    console.log(`Demo Lesson Marks: ${marksCount} records`);
    console.log('Last student is incomplete in Semester 2 (SA2 pending)');

    console.log('DEV Seed Done');
  } catch (err) {
    console.error('Seed Failed:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

seedDev();
