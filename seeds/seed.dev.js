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

const seedDev = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('DB Connected - DEV');

    // DEV ONLY: clear every seedable and dependent collection before re-seeding.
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

    const words = await Category.create({ name: 'Words' });
    const reading = await Category.create({ name: 'Reading' });
    const writing = await Category.create({ name: 'Writing' });

    await Subject.create({
      name: 'English',
      defaultCategories: [
        { categoryId: words._id, maxMarks: 20, order: 1 },
        { categoryId: reading._id, maxMarks: 40, order: 2 },
        { categoryId: writing._id, maxMarks: 40, order: 3 },
      ],
    });
    await Subject.create({
      name: 'Maths',
      defaultCategories: [
        { categoryId: words._id, maxMarks: 20, order: 1 },
        { categoryId: writing._id, maxMarks: 80, order: 2 },
      ],
    });
    console.log('Categories + Subjects');

    for (const className of ['Class 1', 'Class 2', 'Class 3']) {
      const cls = await Class.create({ name: className });
      await Section.create({ classId: cls._id, name: 'A' });
      await Section.create({ classId: cls._id, name: 'B' });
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
