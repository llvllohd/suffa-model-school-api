const roundToTwo = (value) => Number(value.toFixed(2));

// Internal stage config. Calculation uses lesson order only,
// lesson shortName is never used here.
const STAGES = {
  FA1: { semester: 1, orders: [1, 2], max: 10, type: 'FA' },
  FA2: { semester: 1, orders: [3, 4], max: 10, type: 'FA' },
  SA1: { semester: 1, orders: [5, 6], max: 30, type: 'SA' },
  FA3: { semester: 2, orders: [1, 2], max: 10, type: 'FA' },
  FA4: { semester: 2, orders: [3, 4], max: 10, type: 'FA' },
  SA2: { semester: 2, orders: [5, 6], max: 30, type: 'SA' },
};

const getStageConfig = (stage) => STAGES[stage] || null;

const getSemesterStages = (semester) =>
  semester === 1 ? ['FA1', 'FA2', 'SA1'] : ['FA3', 'FA4', 'SA2'];

const getAssessmentTitle = (semester) =>
  semester === 1 ? 'First Assessment Progress Report' : 'Second Assessment Progress Report';

// Lesson scope: empty classIds means all classes,
// empty sectionIds means all sections of the selected classes.
const lessonScopeFilter = (classId, sectionId) => ({
  $and: [
    { $or: [{ classIds: { $size: 0 } }, { classIds: classId }] },
    { $or: [{ sectionIds: { $size: 0 } }, { sectionIds: sectionId }] },
  ],
});

// Converts the total of both lessons of one stage.
// Both lessons must exist and both must have marks, otherwise null.
const calculateLessonGroup = (lessons, marksByLessonId, stage) => {
  const config = getStageConfig(stage);
  if (!config || lessons.length !== 2) return null;

  let obtained = 0;
  let max = 0;
  for (const lesson of lessons) {
    const lessonMark = marksByLessonId.get(String(lesson._id));
    if (!lessonMark || lessonMark.total === null || lessonMark.total === undefined) {
      return null;
    }
    if (!lesson.totalMax || lesson.totalMax <= 0) return null;
    obtained += lessonMark.total;
    max += lesson.totalMax;
  }
  if (max <= 0) return null;
  return roundToTwo((obtained / max) * config.max);
};

// All three stages plus aggregate for one subject.
// Semester 1 returns { FA1, FA2, SA1, Aggregate, maxAggregate, isComplete }
// Semester 2 returns { FA3, FA4, SA2, Aggregate, maxAggregate, isComplete }
const calculateSubjectStages = (subjectLessons, marksByLessonId, semester) => {
  const result = {};
  let aggregate = 0;
  let isComplete = true;

  for (const stage of getSemesterStages(semester)) {
    const { orders } = getStageConfig(stage);
    const groupLessons = subjectLessons.filter((lesson) => orders.includes(lesson.order));
    const value = calculateLessonGroup(groupLessons, marksByLessonId, stage);
    result[stage] = value;
    if (value === null) isComplete = false;
    else aggregate += value;
  }

  result.Aggregate = isComplete ? roundToTwo(aggregate) : null;
  result.maxAggregate = 50;
  result.isComplete = isComplete;
  return result;
};

module.exports = {
  roundToTwo,
  getStageConfig,
  getSemesterStages,
  getAssessmentTitle,
  lessonScopeFilter,
  calculateLessonGroup,
  calculateSubjectStages,
};
