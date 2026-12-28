const mongoose = require('mongoose');
const LessonMark = require('./lessonMark.model');
const Lesson = require('../lessons/lesson.model');
const Category = require('../categories/category.model');
const Student = require('../students/student.model');
const Class = require('../classes/class.model');
const Section = require('../sections/section.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');
const { assertLessonApplicable } = require('../lessons/lesson.helper');

// Convert M:SS time string into total seconds
// Returns null if the format is invalid
const parseTime = (time) => {
  const match = /^(\d+):([0-5]\d)$/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

// Check if a YYYY-MM-DD string is a real calendar date
// This rejects invalid dates like 2026-02-30
const isValidDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

// Load a lesson and enrich its categories with name and type
// Lesson only stores categoryId, so name and type come from Category
// withDeleted keeps the name visible even if Category was soft-deleted later
const loadLesson = async (lessonId) => {
  const lesson = await Lesson.findOne({ _id: lessonId, isActive: true }).lean();
  if (!lesson) throw new ApiError('Lesson not found', 404);

  const categoryIds = lesson.categories.map((category) => category.categoryId);
  const categories = await Category.find({ _id: { $in: categoryIds } })
    .setOptions({ withDeleted: true })
    .select('name type')
    .lean();
  const categoryMap = new Map(categories.map((category) => [String(category._id), category]));

  lesson.categories = lesson.categories.map((category) => {
    const categoryDoc = categoryMap.get(String(category.categoryId));
    return {
      ...category,
      name: categoryDoc?.name || null,
      type: categoryDoc?.type || null,
    };
  });

  return lesson;
};

// Check that the class exists and the section belongs to that class
const assertClassSection = async (classId, sectionId) => {
  const [classDoc, sectionDoc] = await Promise.all([
    Class.exists({ _id: classId, isActive: true }),
    Section.exists({ _id: sectionId, classId, isActive: true }),
  ]);
  if (!classDoc) throw new ApiError('Class not found or inactive', 404);
  if (!sectionDoc) throw new ApiError('Section not found for this class', 404);
};

// Check if the logged-in user can access marks for this lesson, class and section
// First check lesson scope, then teacher allocation
// Admin can access everything, but admin also cannot use wrong-scope lesson
// Teacher can access only if allocated as main teacher for this subject
const assertLessonMarkAccess = async (req, lesson, classId, sectionId) => {
  await assertClassSection(classId, sectionId);

  // Lesson must belong to this class and section
  // Empty classIds/sectionIds in lesson means all classes/sections allowed
  assertLessonApplicable(lesson, classId, sectionId);

  if (req.user.role === 'admin') return null;

  const teacherId = await getTeacherIdFromUser(req.user.id);
  const allocation = await SubjectAllocation.exists({
    subjectId: lesson.subjectId,
    classId,
    sectionIds: sectionId,
    semesters: lesson.semester,
    mainTeacherId: teacherId,
    isActive: true,
  });
  if (!allocation) {
    throw new ApiError(
      'Not authorized to enter marks for this Subject in this Class and Section',
      403,
    );
  }
  return teacherId;
};

// Validate and clean one category mark sent from frontend
// Marks categories store only marks
// Time categories store marks, time and date
const normalizeCategoryMark = (lessonCategory, sentValue) => {
  const marks =
    sentValue?.marks === null || sentValue?.marks === undefined ? null : sentValue.marks;

  if (marks !== null) {
    if (typeof marks !== 'number' || !Number.isFinite(marks)) {
      throw new ApiError(`Marks must be a number for ${lessonCategory.name}`, 400);
    }
    if (marks < 0 || marks > lessonCategory.maxMarks) {
      throw new ApiError(
        `Marks for ${lessonCategory.name} must be between 0 and ${lessonCategory.maxMarks}`,
        400,
      );
    }
  }

  if (lessonCategory.type === 'marks') {
    return marks === null ? { marks: null } : { marks };
  }

  const normalized = { marks };
  if (sentValue?.time !== undefined) normalized.time = sentValue.time;
  if (sentValue?.date !== undefined) {
    if (!isValidDate(sentValue.date)) {
      throw new ApiError(`Date for ${lessonCategory.name} must be a valid YYYY-MM-DD date`, 400);
    }
    normalized.date = sentValue.date;
  }
  return normalized;
};

// Calculate total and status from category marks
// not_started - nothing entered at all
// pending - some categories entered, some still missing
// done - all categories have marks
const calculateLessonMark = (lesson, categoryMarks) => {
  let allMarksNull = true;
  let hasAnyValue = false;
  let total = 0;
  let anyMissing = false;

  for (const category of lesson.categories) {
    const categoryId = String(category.categoryId);
    const value = categoryMarks[categoryId];
    const marks = value?.marks;

    if (marks !== null && marks !== undefined) {
      allMarksNull = false;
      total += marks;
    } else {
      anyMissing = true;
    }

    if (
      value &&
      ((value.marks !== null && value.marks !== undefined) || value.time || value.date)
    ) {
      hasAnyValue = true;
    }
  }

  const status = allMarksNull && !hasAnyValue ? 'not_started' : anyMissing ? 'pending' : 'done';

  return {
    // Total is shown only when all categories are complete
    total: anyMissing ? null : Number(total.toFixed(2)),
    status,
  };
};

// GET merged lesson marks - students of class/section with their saved marks
// No try/catch here, routes already wrap this with catchAsync
exports.getMergedLessonMarks = async (req, res, next) => {
  const { lessonId, classId, sectionId } = req.query;
  const lesson = await loadLesson(lessonId);
  await assertLessonMarkAccess(req, lesson, classId, sectionId);

  const students = await Student.find({ classId, sectionId })
    .populate('userId', 'name isActive')
    .lean();
  const activeStudents = students
    .filter((student) => student.userId?.isActive === true)
    .sort((a, b) => a.rollNumber - b.rollNumber);

  // Search marks by student, not by class and section snapshot.
  // For global or class-wide lesson, transferred student marks still
  // appear in new section screen, snapshot in DB remains old section.
  // For section-specific lesson, new section has its own lesson, so
  // this lesson will be rejected above by scope check for new section.
  const existing = await LessonMark.find({
    lessonId,
    studentId: { $in: activeStudents.map((student) => student._id) },
  }).lean();
  const marksByStudentId = new Map(
    existing.map((lessonMark) => [String(lessonMark.studentId), lessonMark]),
  );

  const rows = activeStudents.map((student) => {
    const saved = marksByStudentId.get(String(student._id));
    return {
      studentId: student._id,
      rollNumber: student.rollNumber,
      studentName: student.userId?.name || null,
      categoryMarks: saved?.categoryMarks || {},
      total: saved?.total ?? null,
      status: saved?.status || 'not_started',
    };
  });

  return ApiResponse.send(
    res,
    200,
    {
      lesson: {
        _id: lesson._id,
        subjectId: lesson.subjectId,
        name: lesson.name,
        shortName: lesson.shortName,
        order: lesson.order,
        semester: lesson.semester,
        calendarMonth: lesson.calendarMonth,
        academicYear: lesson.academicYear,
        classIds: lesson.classIds || [],
        sectionIds: lesson.sectionIds || [],
        categories: lesson.categories,
        totalMax: lesson.totalMax,
      },
      students: rows,
    },
    'Merged Lesson marks fetched successfully',
  );
};

// POST bulk save lesson marks for many students in one request
// No try/catch here, routes already wrap this with catchAsync
exports.bulkSaveLessonMarks = async (req, res, next) => {
  const { lessonId, classId, sectionId, marks } = req.body;
  const lesson = await loadLesson(lessonId);
  await assertLessonMarkAccess(req, lesson, classId, sectionId);

  // Reject duplicate students in the same request
  const seen = new Set();
  for (const row of marks) {
    const key = String(row.studentId);
    if (seen.has(key)) {
      throw new ApiError(`Duplicate student in marks: ${row.studentId}`, 400);
    }
    seen.add(key);
  }
  const studentIds = [...seen];

  // Every student must be active and belong to this class and section
  const students = await Student.find({ _id: { $in: studentIds }, classId, sectionId })
    .populate('userId', 'isActive')
    .lean();
  const activeIds = new Set(
    students
      .filter((student) => student.userId?.isActive === true)
      .map((student) => String(student._id)),
  );
  for (const studentId of studentIds) {
    if (!activeIds.has(studentId)) {
      throw new ApiError(
        `Student ${studentId} is not an active student of this class and section`,
        400,
      );
    }
  }

  const categoryMap = new Map(
    lesson.categories.map((category) => [String(category.categoryId), category]),
  );

  // Fetch existing marks for all students in one query
  const existingMarks = await LessonMark.find({
    lessonId,
    studentId: { $in: studentIds },
  }).lean();
  const existingByStudentId = new Map(
    existingMarks.map((lessonMark) => [String(lessonMark.studentId), lessonMark]),
  );

  // Validate and prepare every row before writing anything
  // If any row is invalid, error is thrown here and nothing is saved
  const operations = marks.map((row) => {
    const existing = existingByStudentId.get(String(row.studentId));

    // Merge new category marks with already saved category marks
    // This allows saving one category at a time without deleting others
    const mergedCategoryMarks = existing?.categoryMarks ? { ...existing.categoryMarks } : {};

    for (const [categoryId, sentValue] of Object.entries(row.categoryMarks)) {
      const category = categoryMap.get(String(categoryId));
      if (!category) {
        throw new ApiError(`Category ${categoryId} is not in this Lesson`, 400);
      }
      mergedCategoryMarks[String(categoryId)] = normalizeCategoryMark(category, sentValue);
    }

    const computed = calculateLessonMark(lesson, mergedCategoryMarks);

    return {
      updateOne: {
        filter: { lessonId, studentId: row.studentId },
        update: {
          // Snapshot fields - written only when record is first created
          // Later transfer must not rewrite previous report history
          $setOnInsert: {
            studentId: row.studentId,
            classId,
            sectionId,
          },
          // These fields update on every save
          $set: {
            subjectId: lesson.subjectId,
            semester: lesson.semester,
            academicYear: lesson.academicYear,
            categoryMarks: mergedCategoryMarks,
            total: computed.total,
            status: computed.status,
            updatedBy: req.user.id,
          },
        },
        upsert: true,
      },
    };
  });

  // One bulk write inside a transaction - all rows save or none save
  // try/finally is only to always close the session, not for error handling
  // Errors still go to catchAsync in routes
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await LessonMark.bulkWrite(operations, { session });
    });
  } finally {
    await session.endSession();
  }

  // Fetch saved records in one query and keep the request order
  const savedMarks = await LessonMark.find({
    lessonId,
    studentId: { $in: studentIds },
  }).lean();
  const savedByStudentId = new Map(
    savedMarks.map((lessonMark) => [String(lessonMark.studentId), lessonMark]),
  );
  const saved = studentIds.map((studentId) => savedByStudentId.get(studentId));

  return ApiResponse.send(
    res,
    200,
    {
      marks: saved.map((lessonMark) => ({
        studentId: lessonMark.studentId,
        categoryMarks: lessonMark.categoryMarks,
        total: lessonMark.total,
        status: lessonMark.status,
        updatedAt: lessonMark.updatedAt,
      })),
    },
    'Lesson marks saved successfully',
  );
};

// GET suggested marks for a time category based on time guide
// No try/catch here, routes already wrap this with catchAsync
exports.getTimeGuideSuggestion = async (req, res, next) => {
  const { lessonId, categoryId, time } = req.query;
  const lesson = await loadLesson(lessonId);

  // Admin can access directly
  // Teacher must be allocated to this subject in this semester
  if (req.user.role !== 'admin') {
    const teacherId = await getTeacherIdFromUser(req.user.id);
    const allocation = await SubjectAllocation.exists({
      subjectId: lesson.subjectId,
      semesters: lesson.semester,
      mainTeacherId: teacherId,
      isActive: true,
    });
    if (!allocation) {
      throw new ApiError('Not authorized to access this Lesson Subject', 403);
    }
  }

  const category = lesson.categories.find((item) => String(item.categoryId) === String(categoryId));
  if (!category) throw new ApiError('Category not found in this Lesson', 404);
  if (category.type !== 'time') {
    throw new ApiError('Time guide is only available for time categories', 400);
  }

  // Find the highest marks whose maxTime is still greater than or equal
  // to the student time. Guides are sorted by marks descending.
  const seconds = parseTime(time);
  let suggestedMarks = null;
  const guides = [...(category.timeGuide || [])].sort((a, b) => b.marks - a.marks);
  for (const guide of guides) {
    const maxSeconds = parseTime(guide.maxTime);
    if (seconds <= maxSeconds) {
      suggestedMarks = guide.marks;
      break;
    }
  }

  return ApiResponse.send(
    res,
    200,
    { suggestedMarks, timeGuide: guides },
    suggestedMarks === null
      ? 'No time guide matches this time'
      : 'Time guide suggestion fetched successfully',
  );
};
