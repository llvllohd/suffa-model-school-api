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
const SubjectAssignment = require('../src/modules/subjectAssignments/subjectAssignment.model');
const MarkSheet = require('../src/modules/markSheets/markSheet.model');
const StudentAttendance = require('../src/modules/studentAttendance/studentAttendance.model');
const TeacherAttendance = require('../src/modules/teacherAttendance/teacherAttendance.model');
const Lesson = require('../src/modules/lessons/lesson.model');
const LessonEntry = require('../src/modules/lessonEntries/lessonEntry.model');
const SemesterReport = require('../src/modules/semesterReports/semesterReport.model');

const seedDev = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('DB Connected - DEV');

    // DEV ONLY: clear every seedable and dependent collection before re-seeding.
    await SemesterReport.deleteMany({});
    await LessonEntry.deleteMany({});
    await Lesson.deleteMany({});
    await MarkSheet.deleteMany({});
    await StudentAttendance.deleteMany({});
    await TeacherAttendance.deleteMany({});
    await SubjectAssignment.deleteMany({});
    await SubjectAllocation.deleteMany({});
    await Student.deleteMany({});
    await Teacher.deleteMany({});
    await User.deleteMany({});
    await Category.deleteMany({});
    await Subject.deleteMany({});
    await Section.deleteMany({});
    await Class.deleteMany({});
    console.log('All Data Wiped - DEV');

    await User.create({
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
    for (const [subject, categoryEntries] of [
      [
        english,
        [
          { categoryId: reading._id, name: 'Reading', maxMarks: 10, type: 'time', timeGuide: [{ marks: 10, maxTime: '0:40' }, { marks: 9, maxTime: '0:50' }] },
          { categoryId: words._id, name: 'Words', maxMarks: 20, type: 'marks', timeGuide: [] },
          { categoryId: writing._id, name: 'Writing', maxMarks: 15, type: 'marks', timeGuide: [] },
        ],
      ],
      [
        maths,
        [
          { categoryId: words._id, name: 'Words', maxMarks: 20, type: 'marks', timeGuide: [] },
          { categoryId: writing._id, name: 'Writing', maxMarks: 25, type: 'marks', timeGuide: [] },
        ],
      ],
    ]) {
      for (const semester of [1, 2]) {
        for (let order = 1; order <= 6; order++) {
          await Lesson.create({
            subjectId: subject._id,
            name: `${subject.name} Lesson ${order}`,
            shortName: `Lesson ${order}`,
            order,
            semester,
            categories: categoryEntries,
            totalMax: categoryEntries.reduce((sum, category) => sum + category.maxMarks, 0),
          });
        }
      }
    }
    console.log('Categories + Subjects + Demo Lessons');

    const seededClassSections = [];
    for (const className of ['Class 1', 'Class 2', 'Class 3']) {
      const cls = await Class.create({ name: className });
      const sectionA = await Section.create({ classId: cls._id, name: 'A' });
      const sectionB = await Section.create({ classId: cls._id, name: 'B' });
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
    await Teacher.create({
      userId: teacherUser._id,
      qualification: 'B.Ed',
      gender: 'Female',
      address: 'Suffah Model School',
      attendanceAssignments: seededClassSections,
    });
    console.log('Demo Teacher: 8888888888 / Teacher@123');

    console.log('DEV Seed Done');
  } catch (err) {
    console.error('Seed Failed:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

seedDev();
