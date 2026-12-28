# Suffah Model School - Enhancement Status

## Implemented

- Teacher attendance-class assignments on `Teacher.attendanceAssignments`.
- `GET /teachers/me/attendance-classes`.
- Category `fullForm` and `type` (`time | marks`) metadata.
- Subject `displayName` and `code`.
- Scoped Lessons with semester, calendar month, academic year, class/section scope, category snapshots and time guides.
- Lesson overlap validation and teacher scope authorization.
- `LessonMark` records keyed by Lesson and student.
- Merged Lesson-mark screen, bulk Lesson-mark save and time-guide suggestion.
- Formative report stage endpoint:
  - `GET /progress-reports/formative`
- FA/SA stage calculation endpoint:
  - `GET /progress-reports/fa-semester`
- Semester report read/save/PDF endpoints:
  - `GET /semester-reports`
  - `POST /semester-reports`
  - `GET /semester-reports/pdf`

## Current Rules

- A Lesson has one category snapshot per category: `categoryId`, `maxMarks`, `order` and optional `timeGuide`.
- Empty `classIds` means all classes. Empty `sectionIds` means all sections. Section-specific Lessons require selected classes.
- Lesson order uniqueness is checked only against overlapping Lesson scopes.
- One `LessonMark` exists per `lessonId + studentId`.
- Marks remain decimal-capable and must stay within the Lesson category maximum.
- Time categories store optional `marks`, `time` and `date`; marks categories store marks only.
- LessonMark `total` and `status` are backend-computed:
  - `done`: all category marks are present
  - `pending`: some category marks are present or missing
  - `not_started`: no category value was entered
- Teachers enter marks only when a matching active SubjectAllocation authorizes the subject, class, section and semester.
- Existing marks lock subject, semester, order, calendar month, academic year and category configuration.
- Formative reports convert category totals to 10/10.
- Semester 1 uses FA1/FA2/SA1; Semester 2 uses FA3/FA4/SA2.
- Semester aggregates scale groups to 10/10/30 and have a maximum of 50.
- SemesterReport stores only remarks, achievements and status. FA/SA values are computed, not stored.

## Remaining Work

- No automated test or lint script is configured.
- `API_KEY` and `PASSWORD_ENCRYPTION_KEY` are declared but not enforced.
- Future frontend work may add explicit month-to-Lesson planning; the backend currently stores `calendarMonth` on each Lesson and filters/report calculations use the academic year and semester.
