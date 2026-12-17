const LessonEntry = require('./lessonEntry.model');
const Lesson = require('../lessons/lesson.model');
const Student = require('../students/student.model');
const Class = require('../classes/class.model');
const Section = require('../sections/section.model');
const SubjectAllocation = require('../subjectAllocations/subjectAllocation.model');
const ApiError = require('@/utils/apiError');
const ApiResponse = require('@/utils/apiResponse');
const { getTeacherIdFromUser } = require('../teachers/teacher.helper');

const parseTime = (time) => {
  const match = /^(\d+):([0-5]\d)$/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

const isValidDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
};

const loadLesson = async (lessonId) => {
  const lesson = await Lesson.findOne({ _id: lessonId, isActive: true }).lean();
  if (!lesson) throw new ApiError('Lesson not found', 404);
  return lesson;
};

const assertClassSection = async (classId, sectionId) => {
  const [classDoc, sectionDoc] = await Promise.all([
    Class.exists({ _id: classId, isActive: true }),
    Section.exists({ _id: sectionId, classId, isActive: true }),
  ]);
  if (!classDoc) throw new ApiError('Class not found or inactive', 404);
  if (!sectionDoc) throw new ApiError('Section not found for this class', 404);
};

const assertLessonEntryAccess = async (req, lesson, classId, sectionId) => {
  await assertClassSection(classId, sectionId);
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
    throw new ApiError('Not authorized to enter marks for this Subject in this Class and Section', 403);
  }
  return teacherId;
};

const normalizeEntryValue = (lessonCategory, sentValue) => {
  const marks =
    sentValue?.marks === null || sentValue?.marks === undefined
      ? null
      : sentValue.marks;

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

const calculateEntry = (lesson, entries) => {
  let allMarksNull = true;
  let hasAnyValue = false;
  let total = 0;
  let anyMissing = false;

  for (const category of lesson.categories) {
    const categoryId = String(category.categoryId);
    const value = entries[categoryId];
    const marks = value?.marks;

    if (marks !== null && marks !== undefined) {
      allMarksNull = false;
      total += marks;
    } else {
      anyMissing = true;
    }

    if (value && (value.marks !== null && value.marks !== undefined || value.time || value.date)) {
      hasAnyValue = true;
    }
  }

  const status = allMarksNull && !hasAnyValue
    ? 'not_started'
    : anyMissing
      ? 'pending'
      : 'done';

  return {
    total: anyMissing ? null : Number(total.toFixed(2)),
    status,
  };
};

exports.getMergedLessonEntries = async (req, res, next) => {
  try {
    const { lessonId, classId, sectionId } = req.query;
    const lesson = await loadLesson(lessonId);
    await assertLessonEntryAccess(req, lesson, classId, sectionId);

    const [students, existing] = await Promise.all([
      Student.find({ classId, sectionId })
        .populate('userId', 'name isActive')
        .lean(),
      LessonEntry.find({ lessonId, classId, sectionId }).lean(),
    ]);

    const entryMap = new Map(existing.map((entry) => [String(entry.studentId), entry]));
    const activeStudents = students
      .filter((student) => student.userId?.isActive === true)
      .sort((a, b) => a.rollNumber - b.rollNumber);

    const rows = activeStudents.map((student) => {
      const saved = entryMap.get(String(student._id));
      return {
        studentId: student._id,
        rollNumber: student.rollNumber,
        studentName: student.userId?.name || null,
        entries: saved?.entries || {},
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
          semester: lesson.semester,
          categories: lesson.categories,
          totalMax: lesson.totalMax,
        },
        students: rows,
      },
      'Merged Lesson entries fetched successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.bulkSaveLessonEntries = async (req, res, next) => {
  try {
    const { lessonId, classId, sectionId, entries } = req.body;
    const lesson = await loadLesson(lessonId);
    await assertLessonEntryAccess(req, lesson, classId, sectionId);

    const seen = new Set();
    for (const row of entries) {
      const key = String(row.studentId);
      if (seen.has(key)) throw new ApiError(`Duplicate student in entries: ${row.studentId}`, 400);
      seen.add(key);
    }

    const students = await Student.find({ _id: { $in: [...seen] }, classId, sectionId })
      .populate('userId', 'isActive')
      .lean();
    const activeIds = new Set(
      students.filter((student) => student.userId?.isActive === true).map((student) => String(student._id)),
    );
    for (const studentId of seen) {
      if (!activeIds.has(studentId)) {
        throw new ApiError(`Student ${studentId} is not an active student of this class and section`, 400);
      }
    }

    const categoryMap = new Map(
      lesson.categories.map((category) => [String(category.categoryId), category]),
    );
    const saved = [];

    for (const row of entries) {
      const existing = await LessonEntry.findOne({ lessonId, studentId: row.studentId }).lean();
      const mergedEntries = existing?.entries ? { ...existing.entries } : {};

      for (const [categoryId, sentValue] of Object.entries(row.entries)) {
        const category = categoryMap.get(String(categoryId));
        if (!category) throw new ApiError(`Category ${categoryId} is not in this Lesson`, 400);
        mergedEntries[String(categoryId)] = normalizeEntryValue(category, sentValue);
      }

      const computed = calculateEntry(lesson, mergedEntries);
      const doc = await LessonEntry.findOneAndUpdate(
        { lessonId, studentId: row.studentId },
        {
          $set: {
            studentId: row.studentId,
            classId,
            sectionId,
            subjectId: lesson.subjectId,
            semester: lesson.semester,
            entries: mergedEntries,
            total: computed.total,
            status: computed.status,
            updatedBy: req.user.id,
          },
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
      ).lean();
      saved.push(doc);
    }

    return ApiResponse.send(
      res,
      200,
      {
        entries: saved.map((entry) => ({
          studentId: entry.studentId,
          entries: entry.entries,
          total: entry.total,
          status: entry.status,
          updatedAt: entry.updatedAt,
        })),
      },
      'Lesson entries saved successfully',
    );
  } catch (err) {
    return next(err);
  }
};

exports.getTimeGuideSuggestion = async (req, res, next) => {
  try {
    const { lessonId, categoryId, time } = req.query;
    const lesson = await loadLesson(lessonId);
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

    const category = lesson.categories.find(
      (item) => String(item.categoryId) === String(categoryId),
    );
    if (!category) throw new ApiError('Category not found in this Lesson', 404);
    if (category.type !== 'time') throw new ApiError('Time guide is only available for time categories', 400);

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
      suggestedMarks === null ? 'No time guide matches this time' : 'Time guide suggestion fetched successfully',
    );
  } catch (err) {
    return next(err);
  }
};
