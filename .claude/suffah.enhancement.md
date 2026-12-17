# Suffah Model School - Remaining Backend Enhancements
# Version: 5.0 - Implemented Features Removed

---

## Scope

This document covers only work not already implemented in the API. Reuse existing user, role, class, section, student, category, subject, SubjectAllocation, SubjectAssignment, mark-sheet, progress-report, and attendance functionality.

Existing behavior to preserve:
- Roles stay `admin | teacher | student`; admin has school-head access.
- Student attendance remains `Present | Absent`, with the existing optional reason for Absent.
- Existing attendance storage remains one class-section-day document containing student records.
- Existing SubjectAllocations continue to authorize subject-based marks work.
- Do not rebuild existing CRUD or replace existing APIs as part of this enhancement.

Remaining additions:
- Teacher attendance-class assignments and class selection for taking attendance.
- Category metadata (`fullForm`, `type`) and Subject metadata (`displayName`, `code`).
- Lessons and lesson entries with time guides and computed marks.
- Lesson-based formative/monthly reporting, FA/SA calculations, semester remarks, and parent PDF.

---

## 1. Teacher Attendance Class Selection

The existing student-attendance endpoints already store Present/Absent records, accept an optional absence reason, and support attendance reads and summaries. Change only how a teacher identifies and is authorized for the class-section:

1. Add `attendanceAssignments: [{ classId, sectionId, isClassTeacher? }]` to the Teacher profile.
2. Extend the existing admin teacher-update flow to manage a teacher's assigned class-sections.
3. Add `GET /teachers/me/attendance-classes` for the signed-in teacher to retrieve the classes and sections they may take attendance for.
4. Change the teacher attendance write request to use `classId`, `sectionId`, `date`, and `records`; do not require `assignmentId`.
5. Authorize attendance list, detail, summary, and write requests by matching the teacher's attendance assignment to the requested class-section. SubjectAllocation/SubjectAssignment is not required for attendance.
6. Preserve current permissions: teachers take student attendance; admin and teachers can view it.
7. Preserve existing status, reason, storage, and summary behavior. Add a future-date check only if required by the final product rules.

---

## 2. Category and Subject Metadata

The existing Category and Subject CRUD remains. Add only the following fields and lesson-related safeguards:

- Category: add `fullForm` and `type` (`time | marks`). A `time` category supports time, date, and marks; a `marks` category supports marks only.
- Category: block changing `type` from `time` to `marks` while a Lesson using it contains time data. Extend the existing delete guard to check Lesson references.
- Subject: add `displayName` for reports and `code`.
- Subject: extend the existing delete guard to check Lesson references.

## 3. Lessons

One Lesson = One entry screen. 6 Lessons per Subject per Semester.

Fields:
- `id`
- `subjectId`
- `name` - e.g. `Our Supporters`
- `shortName` - e.g. `Lesson 1`
- `order` - 1-6 within each semester
- `semester` - 1 | 2
- `categories` - array in display order:
    - `categoryId`
    - `name` - denormalized copy
    - `maxMarks` - e.g. LR=10, SW=20, IQ=15
    - `type` - denormalized `time | marks`
    - `timeGuide` - only if type=time, optional: `[{ marks: 10, maxTime: "0:40" }, { marks: 9, maxTime: "0:50" }]`
- `totalMax` - computed sum of maxMarks
- `isActive`

Examples:
- Science L1: `LR(10,time) + SW(20) + IQ(15) = 45`
- English L1: `LR + SW + IQ + HW` (4 categories, dynamic)
- Maths L1: `Tables + MM + T1 + T2 + T3 + HW + Remark` (all marks, no time)
- Urdu Weak L1: `2LW + 3LW + Sent` (different track, same structure)

Flow - Create Lesson:
1. Receive `subjectId, name, shortName, order, semester, categories[]`.
2. Validate each `categoryId` exists and isActive, `maxMarks > 0`, `timeGuide` only if type=time, `order` unique for subject+semester.
3. Denormalize `name, type` from category.
4. Compute `totalMax = sum(maxMarks)`.
5. Save.

Flow - Update Lesson:
1. If Lesson already has lessonEntries, `maxMarks` cannot change. Block.
2. `timeGuide` can be updated anytime (it is only a guide).

Key rule: `timeGuide` lives on each Lesson's category entry, not globally on Category. The same LR category can have different guides in different Lessons.

---

## 4. Lesson Entry (Merged + Modal)

### 4.1 Collection: lessonEntries
One document per `student + lesson`.

Fields:
- `id`
- `studentId, classId, sectionId, subjectId, lessonId, semester`
- `entries` - object keyed by category ID:
{
    "<categoryId>": { "marks": 9, "time": "0:49", "date": "2026-11-26" }
  }
- `total` - computed, nullable
- `status` - `done | pending | not_started`
- `updatedBy, updatedAt`

Rules:
- Upsert key: `lessonId + studentId`.
- Do not store `total` from frontend. Backend computes.

### 4.2 Teacher Opens Merged Lesson Entry Screen
Input: `lessonId, classId, sectionId`

Backend:
1. Fetch Lesson by `lessonId` to get its `subjectId`.
2. Check: Teacher has a SubjectAllocation where `classId + sectionId + subjectId` matches the Lesson's subject. If not → 403. Example: English Teacher (F1-B, English) tries to open a Science Lesson in F1-B → 403.
3. Fetch Lesson -> return categories in order + timeGuide for time categories.
4. Fetch active Students for class+section, ordered by rollNumber.
5. Fetch lessonEntries for lessonId + classId + sectionId.
6. Left-join: if no entry for student, return empty entries + `status=not_started` + `total=null`.
7. Return combined.

UI shows:
- Main table = Marks only. `LR (10) [⏱️] | SW (20) | IQ (15) | Total (45)`
- Time-based cell shows `Marks + Time`, e.g. `9  0:49`, with ⏱️ icon.
- Normal cells = direct typing.

### 4.3 Teacher Saves Lesson Entry (Bulk)
Input: `lessonId, classId, sectionId, entries: [{ studentId, entries: { "<categoryId>": {marks,time,date} } }]`

Backend per student:
1. Load the Lesson's subject and verify the Teacher has a matching SubjectAllocation for `classId + sectionId + subjectId`. Admin can access any subject.
2. Fetch Lesson to get categories + maxMarks + type.
3. For each category in input:
      - If category not in Lesson, reject.
      - If `marks` not null: must be number, `0 <= marks <= maxMarks`, decimals allowed (`.5`).
      - If type=`time`:
          - `time` if present must be `M:SS`, e.g. `0:49`.
          - `date` if present must be valid date.
          - Allow `time + date` without `marks` (pending).
          - Allow `marks` without `time` (Teacher may have done time on paper).
      - If type=`marks`: ignore `time/date` if sent.
4. Compute `total`:
      - If ANY category in Lesson has `marks == null` -> `total = null`.
      - Else `total = sum(all marks)`.
5. Compute `status`:
      - All marks null + no time -> `not_started`
      - Any marks null -> `pending`
      - Else -> `done`
6. Upsert lessonEntry for `lessonId + studentId`.
7. Return saved entries with computed `total + status`.

Edge: Partial save must succeed. Never block because some students pending.

### 4.4 Time Guide Suggestion
When Teacher clicks ⏱️ cell, frontend opens modal. Backend helper:

Input: `lessonId, categoryId, time`

Backend:
1. Fetch Lesson, find its category entry by `categoryId`, and get `timeGuide`.
2. If no guide -> `suggestedMarks = null`.
3. Find first guide entry where `time <= maxTime`. Guide sorted descending by marks.
      - Example: Guide `10=0:40, 9=0:50`, Time `0:49` -> `0:49 > 0:40` so not 10, `0:49 <= 0:50` so suggest 9.
4. Return `suggestedMarks`. Frontend shows hint. Backend NEVER auto-fills marks. Teacher confirms/overrides.

Modal fields: `Time, Date, Marks, Guide display`. On Save, modal closes, main table updates. Works for N time-based categories - each category has its own modal + guide, no clash, no extra columns.

---

## 5. Lesson-Based Monthly / Formative Report

Input: `classId, sectionId, month, subjectId?`

Backend:
1. Determine Lessons for that month/semester. (If month->lesson mapping not yet defined, use all Lessons in semester.)
2. Access check:
      - If `subjectId` is provided: Subject Teacher can see their Subject only.
      - If no `subjectId`: only Class Teacher / Admin can see all Subjects.
3. For each student, for each subject (allowed), for each category:
      - Collect `marks` from lessonEntries for those Lessons.
      - Convert to 10: `avg = (sum(marks) / sum(maxMarks)) * 10` per category. If no marks, null.
4. Reuse the existing student-attendance summary for the same month; do not duplicate attendance calculations.
5. Return combined: categories (10/10) + attendance.

No write. Pure read + calculation.

---

This is a new lesson-entry-based report. Keep the existing mark-sheet progress-report endpoints and behavior; do not replace or migrate them as part of this enhancement.

## 6. FA / Semester Calculation

Input: `classId, sectionId, subjectId, studentId, semester`

Backend:
1. Access check: Subject Teacher can calculate only their Subject. Class Teacher / Admin can calculate any.
2. Fetch Lessons for subject+semester, order by `order`. Expect 6.
3. Group:
      - FA1 = order 1, 2
      - FA2 = order 3, 4
      - SA1 = order 5, 6 (Lesson 5+6 itself IS SA exam, no separate exam)
4. Fetch lessonEntries for student + those lessons.
5. For each group:
      - If any lesson in group has `total == null` -> group result = null (pending).
      - Else `lessonTotal = sum(total)`, `lessonMax = sum(totalMax)` from Lessons.
      - FA1 = `lessonTotal / lessonMax * 10`
      - FA2 = `lessonTotal / lessonMax * 10`
      - SA1 = `lessonTotal / lessonMax * 30`
      - Round to 2 decimals.
6. Aggregate = `FA1 + FA2 + SA1` (if any null, aggregate=null). Max = 50.
7. Return FA1, FA2, SA1, Aggregate per subject.

Generic formula - works for any subject even if per-lesson max is not 45, because it uses `total / max`.

---

## 7. Semester Report (Parent Report)

### 7.1 Collection: semesterReports
One per `student + semester`. Stores ONLY Remarks + Achievements. FA/SA computed, not stored.

Fields: `id, studentId, classId, sectionId, semester, remarks, achievements, status (draft/final), createdAt, updatedAt`

### 7.2 Teacher Opens Semester Report
Input: `classId, sectionId, studentId, semester`

Backend:
1. Access: Class Teacher / Admin can view all Subjects. Subject Teacher can view their Subject only; require Class Teacher or Admin for a full Parent Report.
2. Fetch all active Subjects.
3. For each Subject, run FA/Semester Calculation (Section 6).
4. Compute:
      - `totalObtained = sum(aggregate)` for subjects where aggregate not null.
      - `totalMax = count(subjects) * 50` (e.g. 8 subjects = 400)
      - `percentage = totalObtained / totalMax * 100`, rounded to 2 decimals. e.g. `399 / 400 * 100 = 99.75`
5. Fetch semesterReports row for student+semester to get `remarks, achievements, status`. If none, return empty + `status=draft`.
6. Return: student info + subjects array (FA1, FA2, SA1, Aggregate) + total + percentage + remarks + achievements.

### 7.3 Teacher Saves Remarks / Achievements
Input: `studentId, classId, sectionId, semester, remarks, achievements`

Backend:
1. Verify: only Class Teacher / Admin can save Remarks (Subject Teacher cannot, because Remarks are for the whole student, not one subject).
2. Upsert semesterReports for `studentId + semester`.
3. Do NOT accept FA/SA values from frontend. Always computed.
4. Return saved remarks.

### 7.4 PDF / Print
Backend generates PDF from the same data as Section 7.2.
Must include: Student Name, Class, Section, Roll Number, Date, Table (FA1, FA2, SA1, Aggregate), Total, Percentage, Remarks, Achievements, Teacher Sign placeholder, Admin/Principal Sign placeholder.
Use `displayName` for subjects.

---

## 8. New Validation and Authorization Rules

- Lesson Entry Marks: `0 <= marks <= maxMarks`, decimals allowed.
- Time: format `M:SS`, e.g. `0:49`. Reject invalid.
- Total / FA / SA / Aggregate / Percentage: always backend-computed, never trust frontend.
- Save must allow partial / pending.
- Teacher access:
    - Attendance: attendance assignment for the selected Class+Section; SubjectAllocation is not required.
    - Lesson Entry: SubjectAllocation must match Class+Section+Subject.
    - Semester Report (full): Class Teacher / Admin only.
- `order` unique per subject+semester.

---

## 9. Implementation Boundaries

- Reuse existing Users, Teacher/Student profiles, Classes, Sections, Categories, Subjects, SubjectAllocations, SubjectAssignments, MarkSheets, attendance records, and attendance-summary behavior.
- Do not add a role or rebuild existing CRUD.
- Keep the existing mark-sheet and progress-report APIs working. Any migration or retirement of that workflow is a separate decision.
- Store only lesson entries and semester remarks/achievements for the new workflow. Compute lesson totals and FA/SA/report aggregates when saving or reading; never accept computed totals from the frontend.
- Keep names, category types, max marks, and time guides data-driven.
- Time guides only suggest marks; teachers confirm the marks.
- Allow partial lesson-entry saves.
- Use a modal for time-based categories; do not add fixed time/date columns to the lesson table.

---

## 10. Remaining Flow

Add teacher attendance-class assignments and the teacher class-selection flow.
-> Add Category/Subject metadata needed by Lessons.
-> Add Lessons with category snapshots and per-lesson time guides.
-> Add one lesson entry per student per lesson; enforce subject-level access and compute total/status.
-> Add lesson-based monthly reports and compute FA1 (Lessons 1+2 -> 10), FA2 (Lessons 3+4 -> 10), SA1 (Lessons 5+6 -> 30), and aggregate (50).
-> Add semester remarks/achievements and a parent report PDF for Class Teachers/Admin.