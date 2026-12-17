require('module-alias/register');
require('dotenv').config();
const mongoose = require('mongoose');

const User = require('../src/modules/users/user.model');
const Category = require('../src/modules/categories/category.model');
const Subject = require('../src/modules/subjects/subject.model');
const Class = require('../src/modules/classes/class.model');
const Section = require('../src/modules/sections/section.model');

const seedProd = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('DB Connected - PROD');

    // PROD: this script never deletes records.
    const ADMIN_PHONE = process.env.ADMIN_SEED_PHONE || '9999999999';
    const ADMIN_EMAIL = process.env.ADMIN_SEED_EMAIL || 'admin@suffa.com';
    const ADMIN_PASSWORD = process.env.ADMIN_SEED_PASSWORD || 'Admin@123';

    const admin = await User.findOne({ $or: [{ phone: ADMIN_PHONE }, { email: ADMIN_EMAIL }] });
    if (!admin) {
      await User.create({
        name: 'Admin',
        email: ADMIN_EMAIL,
        phone: ADMIN_PHONE,
        password: ADMIN_PASSWORD,
        role: 'admin',
      });
      console.log('Admin Created:', ADMIN_PHONE);
    } else {
      console.log('Admin Already Exists - Skipped');
    }

    const getOrCreateCategory = async (name) => {
      let category = await Category.findOne({ name });
      if (!category) {
        category = await Category.create({
          name,
          fullForm: name,
          type: name === 'Reading' ? 'time' : 'marks',
        });
      } else {
        let changed = false;
        if (!category.fullForm) {
          category.fullForm = name;
          changed = true;
        }
        if (!category.type) {
          category.type = name === 'Reading' ? 'time' : 'marks';
          changed = true;
        }
        if (changed) await category.save();
      }
      return category;
    };

    const words = await getOrCreateCategory('Words');
    const reading = await getOrCreateCategory('Reading');
    const writing = await getOrCreateCategory('Writing');
    console.log('Categories Checked');

    const getOrCreateSubject = async (name, defaultCategories) => {
      let subject = await Subject.findOne({ name });
      if (!subject) {
        subject = await Subject.create({
          name,
          displayName: name === 'Maths' ? 'Mathematics' : name,
          code: name === 'Maths' ? 'MATH' : 'ENG',
          defaultCategories,
        });
      } else {
        let changed = false;
        if (!subject.displayName) {
          subject.displayName = name === 'Maths' ? 'Mathematics' : name;
          changed = true;
        }
        if (!subject.code) {
          subject.code = name === 'Maths' ? 'MATH' : 'ENG';
          changed = true;
        }
        if (changed) await subject.save();
      }
      return subject;
    };

    await getOrCreateSubject('English', [
      { categoryId: words._id, maxMarks: 20, order: 1 },
      { categoryId: reading._id, maxMarks: 40, order: 2 },
      { categoryId: writing._id, maxMarks: 40, order: 3 },
    ]);
    await getOrCreateSubject('Maths', [
      { categoryId: words._id, maxMarks: 20, order: 1 },
      { categoryId: writing._id, maxMarks: 80, order: 2 },
    ]);
    console.log('Subjects Checked');

    for (const className of ['Class 1', 'Class 2', 'Class 3']) {
      let cls = await Class.findOne({ name: className });
      if (!cls) cls = await Class.create({ name: className });

      for (const sectionName of ['A', 'B']) {
        const exists = await Section.findOne({ classId: cls._id, name: sectionName });
        if (!exists) await Section.create({ classId: cls._id, name: sectionName });
      }
    }
    console.log('Classes + Sections Checked');

    console.log('PROD Seed Done - Safe To Run Again');
  } catch (err) {
    console.error('Seed Failed:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

seedProd();