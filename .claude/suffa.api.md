# Suffa Model School API Reference

This file documents the API currently mounted by `src/app.js`. It is the frontend-facing contract for endpoint paths, roles, validation, requests, and responses. It is not a frontend scaffolding or build plan.

## Conventions

- Base path: `/api/v1`; `GET /health` is unprefixed.
- Authenticated requests use cookies (`token`, `refreshToken`) with credentials enabled. Do not send or store JWTs in frontend code or add an `Authorization` header.
- Unless marked public, routes require authentication. Roles are `admin`, `teacher`, and `student`.
- Success envelope: `{ success: true, statusCode, data, message? }`. `data` contains the resource key(s) described below or `null`.
- Error envelope: `{ success: false, message, requestId, errors?, stack? }`. `stack` is development-only. Validation errors are HTTP 400 and include `errors: [{ field, message }]`.
- Validated body, query, and params schemas are strict: unknown fields are rejected. Endpoints without a query schema ignore extra query parameters.
- Object IDs are 24-character hexadecimal strings. Most list query IDs are strings; numbers in JSON request bodies must be numbers (not numeric strings).
- Pagination defaults to `page=1`, `limit=10` unless stated otherwise; maximum limit is 100. Paginated response data includes `pagination: { total, page, pages, limit, hasNextPage, hasPrevPage }`.
- Soft-delete fields are not universal. `User`, `Class`, `Section`, `Category`, `Subject`, `SubjectAllocation`, and `SubjectAssignment` have `isDeleted`, `deletedAt`, `deletedBy`; these schemas also have `isActive`. Teacher/Student profile records rely on their linked User; mark sheets and attendance records have neither status nor soft-delete fields. Do not submit audit fields.
- Common error statuses: `400` invalid input/domain rule, `401` missing/expired authentication, `403` forbidden role/resource access, `404` resource missing, `409` duplicate or conflicting state, `423` locked login, `429` rate limit. Error `message` is user-readable; validation `errors` gives field-level details.

## Authentication and account endpoints

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /auth/login` | Public; rate-limited | Body `{ phone, password }`. Phone accepts common `+91`/spaces/hyphens and normalizes to 10 digits; password is a string. Body is strict. | `200`, `{ user }`, sets `token` and `refreshToken` cookies. `user` is the merged identity shape below. |
| `POST /auth/forgot-password` | Public; rate-limited | Body `{ email }`; valid email, normalized lowercase. | `200`, `data: null`; same success message whether the account exists (prevents enumeration). |
| `POST /auth/forgot-password/otp` | Public; rate-limited | Body `{ email }`; same email validation. | `200`, `data: null`; same response whether account exists. |
| `POST /auth/verify-otp` | Public; rate-limited | Body `{ email, otp }`; OTP is exactly six digits. | `200`, `{ otpSessionToken }`. |
| `POST /auth/password/reset/otp` | Public; rate-limited | Body `{ otpSessionToken, password, confirmPassword }`; password 6–128 chars and confirmation must match. | `200`, `{ user }`, sets auth cookies. |
| `POST /auth/password/reset/:token` | Public; rate-limited | Param token: 64 lowercase hex chars. Body `{ password, confirmPassword }`; password 6–128 chars and confirmation must match. | `200`, `{ user }`, sets auth cookies. |
| `POST /auth/refresh-token` | Refresh cookie | No body. Requires a valid `refreshToken` cookie. | `200`, `data: null`; rotates the `token` cookie. |
| `POST /auth/logout` | Any authenticated role | No body. | `200`, `data: null`; clears both auth cookies and invalidates refresh tokens. |
| `GET /users/me` | Any authenticated role | No query or body. | `200`, `{ user }`. |
| `PATCH /users/me/password` | Any authenticated role | Body `{ oldPassword, newPassword }`. Both strings; new password 6–128 chars and must differ from old. **No `confirmPassword` field.** | `200`, `{ user }`, refresh tokens invalidated and auth cookies reissued. |
| `POST /users` | Admin | See role-specific create-user fields below. | `201`, `{ user }`, containing the created account and profile. |

Forgot-password link and OTP flows are role-agnostic and can be used by active student accounts. Admins can also reset a student's password through `POST /students/:id/reset-password` (see Students). Signed-in students can change their own password through `PATCH /users/me/password`.

### User response shape

`user` is a sanitized merged identity. Common fields: `{ _id, name, email, phone, role, avatar, isActive, profileId? }`. `avatar` is the URL or `null`. `profileId` is the Teacher/Student profile ID and is absent for admins. Teacher profile fields may include `qualification`, `dateOfBirth`, `gender`, `address`; student profile fields may include `rollNumber`, `admissionNumber`, `guardianName`, `guardianPhone`, `dateOfBirth`, `gender`, `address`, `class: {_id,name}`, and `section: {_id,name}`. Undefined profile fields are omitted. Passwords and security/token fields are never returned.

### Create user request

`POST /users` body is strict. Common required fields: `{ name, email, phone, password, role }`.

- `name`: trimmed string, 2–50 chars.
- `email`: valid email, normalized lowercase, max 254 chars.
- `phone`: valid Indian 10-digit mobile after normalization.
- `password`: 6–128 chars.
- `role`: `admin | teacher | student`.
- Optional profile fields: `qualification` (1–100 chars; only accepted for teacher role), `dateOfBirth` (valid date, not future), `gender` (`Male|Female`), `address` (1–500 chars). Date, gender, and address are accepted by validation for any role, but the controller stores them only on teacher/student profiles; they have no effect for admins.
- Student-only fields: `classId` and `sectionId` (required ObjectIds), `rollNumber` (required integer ≥1); optional `admissionNumber` (1–20 chars), `guardianName` (2–50 chars), `guardianPhone` (10-digit Indian number), `dateOfBirth`, `gender`, `address`.
- Student fields are rejected for other roles; `qualification` is rejected except for teachers. Student section must belong to the selected active class. Duplicate active email/phone, student roll number within class/section, or admission number returns conflict.

## Master data

For these resources, list/detail responses include active records only. Create/update responses contain the sanitized resource object; delete responses have `data: null`. Responses exclude internal audit fields (`__v`, `isDeleted`, `deletedAt`, `deletedBy`) and timestamps.

### Classes

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /classes` | Admin, Teacher | No query. | `200`, `{ classes: [class] }`, sorted by numeric-aware name. Each list item includes `sectionCount`. |
| `GET /classes/:id` | Admin, Teacher | `id` must be ObjectId. | `200`, `{ class }`. |
| `POST /classes` | Admin | `{ name, description? }`; name 1–50 chars; description ≤200 chars (empty string clears). | `201`, `{ class }`. |
| `PATCH /classes/:id` | Admin | `{ name?, description? }`; at least one field. | `200`, `{ class }`. |
| `DELETE /classes/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if referenced by a section, student, allocation, attendance, or an active teacher's attendance assignment. |

Class shape: `{ _id, name, description?, isActive, sectionCount? }`. `sectionCount` is included in `GET /classes` and is the number of active sections for that class; it is not populated on create/update/detail responses.

### Sections

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /sections?classId=` | Admin, Teacher | Optional `classId` ObjectId; no other query keys. | `200`, `{ sections: [section] }`. Each list item includes `studentCount`. |
| `GET /sections/:id` | Admin, Teacher | ObjectId param. | `200`, `{ section }`. |
| `POST /sections` | Admin | `{ classId, name }`; class ObjectId, name 1–20 chars; class must be active. | `201`, `{ section }`. |
| `PATCH /sections/:id` | Admin | `{ name, classId? }`; `name` is required (1–20 chars), optional class ObjectId. | `200`, `{ section }`. |
| `DELETE /sections/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if referenced by a student, active allocation, or an active teacher's attendance assignment. |

Section shape: `{ _id, classId, name, isActive, studentCount? }`; list/detail may return `classId` as an ID, while populated contexts may return `{_id,name}`. `studentCount` is included in `GET /sections` and counts students assigned to that section; it is not populated on create/update/detail responses.

### Categories

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /categories` | Admin, Teacher | No query. | `200`, `{ categories: [category] }`. |
| `GET /categories/:id` | Admin, Teacher | ObjectId param. | `200`, `{ category }`. |
| `POST /categories` | Admin | `{ name, fullForm?, type? }`; name trimmed 2–50 chars, full form trimmed max 100 chars, type `time|marks` (default `marks`). | `201`, `{ category }`. |
| `PATCH /categories/:id` | Admin | `{ name?, fullForm?, type? }`; at least one field, same field validation. `isActive` cannot be changed here. | `200`, `{ category }`. |
| `DELETE /categories/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if used in a subject, assignment, mark sheet, or Lesson. |

Category shape: `{ _id, name, fullForm?, type, isActive }`.

### Subjects

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /subjects` | Admin, Teacher | No query. | `200`, `{ subjects: [subject] }`; includes active default categories populated with names. |
| `GET /subjects/:id` | Admin, Teacher | ObjectId param. | `200`, `{ subject }`. |
| `POST /subjects` | Admin | `{ name, displayName?, code?, defaultCategories? }`; name and displayName 2–50 chars, code max 30 chars. Defaults are up to 20 `{ categoryId, maxMarks, order? }` items. Category ID ObjectId; `maxMarks` integer 1–1000; `order` optional integer ≥1. Categories must be active; duplicate category/order rejected. | `201`, `{ subject }`. |
| `PATCH /subjects/:id` | Admin | `{ name?, displayName?, code?, defaultCategories? }`; at least one field. Empty array clears defaults; same item rules as create. | `200`, `{ subject }`. |
| `DELETE /subjects/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 409 if an active allocation or Lesson uses it. |

Master-data response shape excludes audit/internal fields such as `__v`, `isDeleted`, `deletedAt`, `deletedBy`, `createdAt`, and `updatedAt`.

Subject shape: `{ _id, name, displayName?, code?, isActive, defaultCategories: [{ categoryId, maxMarks, order }] }`.

### Lessons

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /lessons` | Admin, Teacher | `?subjectId=&semester=&page=&limit=`; semester 1–2. | `200`, `{ lessons: [lesson], pagination }`. |
| `GET /lessons/:id` | Admin, Teacher | ObjectId param. | `200`, `{ lesson }`. |
| `POST /lessons` | Admin | `{ subjectId, name, shortName, order, semester, categories }`. Order 1–6; semester 1–2; categories are unique active Category IDs with positive `maxMarks` and optional `timeGuide` entries for time categories. | `201`, `{ lesson }`; duplicate subject/semester/order returns 409. |
| `PATCH /lessons/:id` | Admin | Any Lesson field except `isActive`, at least one field. If entries exist, Subject/Semester cannot change, category set/max marks cannot change, but time guides can update. | `200`, `{ lesson }`. |
| `DELETE /lessons/:id` | Admin | ObjectId param. | `200`, `data: null`; soft-deletes. Fails with 409 if Lesson entries exist. |

Lesson shape: `{ _id, subjectId, name, shortName, order, semester, categories: [{ categoryId, name, maxMarks, type, timeGuide: [{ marks, maxTime }] }], totalMax, isActive, ... }`.

### Lesson entries

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /lesson-entries/merged?lessonId=&classId=&sectionId=` | Admin, Teacher | All IDs required. Teacher must have a matching active SubjectAllocation for the Lesson Subject, class, section, and semester. | `200`, `{ lesson, students: [{ studentId, rollNumber, studentName, entries, total, status }] }`. Missing entries return `entries: {}`, `status: not_started`, `total: null`. |
| `POST /lesson-entries/bulk` | Admin, Teacher | `{ lessonId, classId, sectionId, entries: [{ studentId, entries: { "<categoryId>": { marks?, time?, date? } } }] }`. Marks decimal allowed; range `0–maxMarks`. Time and date apply to time categories only. Category IDs must belong to the Lesson. Partial saves allowed. | `200`, `{ entries: [{ studentId, entries, total, status, updatedAt }] }`. |
| `GET /lesson-entries/suggest?lessonId=&categoryId=&time=` | Admin, Teacher | IDs required; `time` must use `M:SS`. | `200`, `{ suggestedMarks, timeGuide }`. Never fills marks automatically. |

Lesson Entry totals and status are backend-computed. `status` is `done`, `pending`, or `not_started`; `total` is `null` while any Lesson category mark is missing.

### Lesson monthly reports

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /progress-reports/lesson-monthly?classId=&sectionId=&month=YYYY-MM&subjectId?` | Admin, Teacher | ObjectId class/section required; month required as `YYYY-MM`; optional subject ObjectId. Month January-June maps to Semester 1 and July-December maps to Semester 2 until a month-to-Lesson mapping is added. | `200`, `{ lessonMonthlyReport: { classId, sectionId, month, semester, subjectId, reports } }`. |

Without `subjectId`, only Admin or a marked Class Teacher may view all subjects. With `subjectId`, a teacher must have an active matching SubjectAllocation for the class, section, subject, and semester. Categories are aggregated across active Lessons and converted to 10/10 using `sum(marks) / sum(maxMarks) * 10`; missing marks return `null`. Attendance is reused from the existing monthly Student Attendance calculation.

### FA / semester calculations

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /progress-reports/fa-semester?classId=&sectionId=&subjectId=&studentId=&semester=` | Admin, Teacher | All IDs required; semester `1|2`. Teacher must have a matching active SubjectAllocation or be a marked Class Teacher for the class-section. | `200`, `{ faSemester: { studentId, classId, sectionId, subject, semester, FA1, FA2, SA1, Aggregate, maxAggregate } }`. |

FA1 uses Lessons 1–2 and scales to 10. FA2 uses Lessons 3–4 and scales to 10. SA1 uses Lessons 5–6 and scales to 30. If a group contains no Lessons or any grouped Lesson Entry has `total: null`, that group is `null`. Aggregate is `null` when any group is `null`; otherwise it is `FA1 + FA2 + SA1`, with a maximum of 50. All values are backend-computed and rounded to 2 decimals.

### Semester reports

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /semester-reports?classId=&sectionId=&studentId=&semester=` | Admin, marked Class Teacher | Semester `1|2`; active student must belong to the class and section. | `200`, `{ semesterReport: { student, class, section, semester, subjects, total, remarks, achievements, status } }`. |
| `POST /semester-reports` | Admin, marked Class Teacher | `{ studentId, classId, sectionId, semester, remarks?, achievements?, status? }`; remarks and achievements max 2000 chars; status `draft|final`. | `200`, `{ semesterReport: { remarks, achievements, status } }`. FA/SA values are never accepted or stored. |
| `GET /semester-reports/pdf?classId=&sectionId=&studentId=&semester=` | Admin, marked Class Teacher | Same query validation as semester report. | `200 application/pdf`; generated PDF includes student details, subject table, totals, percentage, remarks, achievements, and sign placeholders. |

## Teachers and students

`status` is `active | inactive | all`; admin defaults to `all`, while teacher callers always see active users regardless of the supplied status. The profile IDs (`:id`) are Teacher/Student profile IDs, not User IDs. A soft-deleted linked User is hidden from normal lists/details and cannot log in. Pagination applies before returning the requested page, and the response includes pagination metadata.

### Teachers

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /teachers?status=&search=&page=&limit=` | Admin, Teacher | `status` enum optional; optional trimmed `search` string (1–100 chars); `page` integer ≥1; `limit` 1–100. Unknown query keys rejected. | `200`, `{ teachers: [teacher], pagination, counts: { total, active, inactive } }`. |
| `GET /teachers/me/attendance-classes` | Teacher | No params. | `200`, `{ classes: [{ classId, className, sectionId, sectionName, isClassTeacher }] }`; the class-sections the admin assigned this teacher for student attendance (inactive/deleted skipped). Declared before `/:id`. |
| `GET /teachers/:id` | Admin, Teacher | ObjectId param. Teacher callers can view only their own active profile. | `200`, `{ teacher }`. |
| `PATCH /teachers/:id` | Admin | `{ name?, qualification?, dateOfBirth?, gender?, address?, attendanceAssignments?: [{ classId, sectionId, isClassTeacher? }] }`; at least one field. `attendanceAssignments` replaces the whole list (`[]` clears it); no duplicate class+section, max 50; each class/section must be active and the section must belong to the class. Name 2–50, qualification 1–100, date not future, gender `Male|Female`, address 1–500. Email, phone, password, and status are not accepted. | `200`, `{ teacher }`. |
| `PATCH /teachers/:id/status` | Admin | `{ isActive: boolean }` only. | `200`, `{ teacher }`. Deactivation invalidates sessions; activation is reversible. |
| `POST /teachers/:id/reset-password` | Admin | ObjectId param; no body. | `200`, `{ teacher, tempPassword, name, phone }`; generates a temporary password and invalidates existing sessions. Share the returned password securely; it is returned only in this response. |
| `DELETE /teachers/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes linked User, invalidates sessions, retains Teacher profile for historical references. |
| `POST /teachers/:id/restore` | Admin | ObjectId param; no body. | `200`, `{ teacher }`; restored account stays inactive. 409 if email/phone was reused; 400 if not deleted. |

Teacher shape: `{ _id /*Teacher profile ID*/, qualification?, dateOfBirth?, gender?, address?, user: { _id, name, email, phone, role, avatar, isActive }, ... }`. In this endpoint, populated `user.avatar` is the avatar object when set (not the merged-user URL value).

`search` matches linked User name, email, or phone, and Teacher qualification. `counts` reflects all non-deleted teachers, independent of `search`, `status`, and pagination.

### Students

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /students?classId=&sectionId=&status=&search=&page=&limit=` | Admin, Teacher | Optional ObjectId `classId`, `sectionId`; optional status enum; optional trimmed `search` string (1–100 chars); page integer ≥1; limit 1–100. Unknown query keys rejected. | `200`, `{ students: [student], pagination, counts: { total, active, inactive } }`. |
| `GET /students/:id` | Admin, Teacher, Student | ObjectId param. Student caller can view own profile only; non-admin callers cannot view inactive profiles. | `200`, `{ student }`. |
| `PATCH /students/:id` | Admin | At least one of `{ name?, classId?, sectionId?, rollNumber?, admissionNumber?, dateOfBirth?, gender?, address?, guardianName?, guardianPhone? }`. IDs ObjectIds; roll integer ≥1; dates not future; gender `Male|Female`; phone 10 digits. Email/phone/password/status are not accepted. | `200`, `{ student }`. Section must belong to class; duplicate roll/admission identifiers conflict. |
| `PATCH /students/:id/status` | Admin | `{ isActive: boolean }` only. | `200`, `{ student }`. Deactivation invalidates sessions; activation is reversible. |
| `POST /students/:id/reset-password` | Admin | ObjectId param; no body. | `200`, `{ student, tempPassword, name, phone }`; generates a temporary password, invalidates existing sessions, and clears login lockout. Share the password securely; it is returned only in this response. |
| `DELETE /students/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes linked User, invalidates sessions, retains Student profile for history. |
| `POST /students/:id/restore` | Admin | ObjectId param; no body. | `200`, `{ student }`; restored account stays inactive. 409 if email, phone, roll number, or admission number was reused; 400 if not deleted. |

Student shape: `{ _id /*Student profile ID*/, rollNumber, admissionNumber?, guardianName?, guardianPhone?, dateOfBirth?, gender?, address?, user: { _id, name, phone, role, avatar, isActive }, class: {_id,name}, section: {_id,name}, ... }`.

`search` matches linked User name, email, or phone, and Student guardian name, guardian phone, admission number, or numeric roll number. Class and section filters apply to the returned students. `counts` reflects all non-deleted students within those class/section filters, independent of `search` and `status`.

## Subject allocations

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /subject-allocations` | Admin | `{ subjectId, classId, sectionIds, semesters?, mainTeacherId }`; IDs ObjectIds; non-empty unique section IDs; optional non-empty unique semester numbers from `[1,2]`. Subject/class/sections/teacher must be active and sections belong to class. Omitted semesters default to `[1,2]`. | `201`, `{ allocation }`. Overlap returns 409. |
| `GET /subject-allocations?classId=&subjectId=&page=&limit=` | Admin, Teacher | Optional ObjectId filters; page ≥1; limit 1–100. Teacher sees only own allocations. | `200`, `{ allocations: [allocation], pagination }`. |
| `GET /subject-allocations/:id` | Admin, Teacher | ObjectId param. Teacher can view only own allocation. | `200`, `{ allocation }`. |
| `PATCH /subject-allocations/:id` | Admin | At least one of `{ sectionIds?, semesters?, mainTeacherId? }`; same ID/array validation as create. Sections/semesters cannot change after assignments exist. Main teacher must be active. | `200`, `{ allocation }`. Overlap or locked section/semester update returns 409. |
| `DELETE /subject-allocations/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. 409 if active monthly assignments exist. |

Allocation shape: `{ _id, subject: {_id,name}, class: {_id,name}, sections: [{_id,name}], semesters, mainTeacher: teacher, isActive, ... }`.

## Subject assignments

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /subject-assignments` | Admin, Teacher | `{ allocationId, semester, calendarMonth, academicYear, categoriesOverride?, removedCategoryIds? }`. IDs ObjectIds; semester 1–2; month 1–12; year 2000–2100. Override is up to 20 unique `{categoryId,maxMarks,order?}` items (`maxMarks` integer 1–1000, order integer ≥1); removed IDs up to 20 unique ObjectIds. Lists cannot overlap. At least one effective category required. Teacher must be allocation's main teacher. | `201`, `{ assignment }`; duplicate allocation/year/semester/month returns 409. |
| `GET /subject-assignments?allocationId=&semester=&calendarMonth=&academicYear=&status=&page=&limit=` | Admin, Teacher | All optional; IDs ObjectId; semester 1–2; month 1–12; year 2000–2100; status `pending|completed`; page ≥1; limit 1–100. Teacher sees own and unexpired shared assignments. | `200`, `{ assignments: [assignment], pagination }`. |
| `GET /subject-assignments/:id` | Admin, Teacher | ObjectId param. Teacher must be main or currently shared teacher; expired share returns 403. | `200`, `{ assignment }`. |
| `PATCH /subject-assignments/:id` | Admin, Main Teacher | At least one of `{ categoriesOverride?, removedCategoryIds?, status? }`; same category validation; status `pending|completed`. Completed assignments cannot be edited. Category changes are blocked with 409 after marks exist; at least one effective category must remain. | `200`, `{ assignment }`. |
| `DELETE /subject-assignments/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes and clears share state. 409 if marks exist. |
| `POST /subject-assignments/:id/share` | Admin, Main Teacher | `{ sharedToTeacherId, sharedUntil? }`; teacher ID ObjectId; optional future date. Cannot share completed assignment, to main teacher, or to self. Recipient must be active. | `200`, `{ assignment }`. |
| `POST /subject-assignments/:id/unshare` | Admin, Main Teacher or original sharer | ObjectId param; no body. | `200`, `data: null`. |

Assignment shape includes `{ _id, allocation, semester, calendarMonth, monthLabel, academicYear, status, isActive, sharedUntil, subject, mainTeacher, sharedToTeacher, sharedBy, categoriesOverride, removedCategoryIds, effectiveCategories }`. `effectiveCategories` is sorted `{ categoryId, name, maxMarks, order }[]`; use it rather than subject defaults. Effective categories are snapshotted when an assignment is created and when its category settings are changed, so later subject-default edits do not affect the assignment or its marks.

## Mark sheets and progress reports

### Mark sheets

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /mark-sheets/bulk` | Teacher | `{ assignmentId, sheets: [{ studentId, marks: [{ categoryId, obtainedMarks }] }] }`; all IDs ObjectIds; arrays non-empty; `obtainedMarks` number ≥0. Body is strict; do not send `maxMarks`. Each student must be active and within allocation class/sections; marks must include every effective category exactly once and not exceed its max. Duplicate students/categories rejected. | `200`, `{ markSheets: [markSheet] }`; transaction is all-or-nothing. |
| `GET /mark-sheets?assignmentId=&studentId=&monthKey=&page=&limit=` | Admin, Teacher, Student | Optional IDs; month key `YYYY-MM`; page ≥1; limit 1–100. Teacher must send `assignmentId` and have main/shared access. Student sees own marks only; requesting another student's ID returns 403. | `200`, `{ markSheets: [markSheet], pagination }`. |
| `GET /mark-sheets/:id` | Admin, Teacher, Student | ObjectId param. Teacher assignment access required; student can read own sheet only. | `200`, `{ markSheet }`. |

Mark-sheet shape: `{ _id, assignment: {_id,semester,calendarMonth,academicYear,status}, student, enteredByTeacher, semester, monthKey, marks: [{categoryId,name,obtainedMarks,maxMarks}], total, totalMax, ... }`. There is no delete endpoint.

### Progress reports

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /progress-reports?studentId=&monthKey=` | Admin, Teacher, Student | Required student ObjectId and `YYYY-MM`. Student may request own report only. Teacher must have taught/shared at least one marked assignment for that student/month. | `200`, `{ progressReport }`; 404 if no marks. |
| `GET /progress-reports/class?classId=&sectionId=&monthKey=&page=&limit=` | Admin, Teacher | Required ObjectIds and `YYYY-MM`; page ≥1; limit 1–100 (default 20). Teacher must have entered marks in that class/section/month. | `200`, `{ progressReports: [progressReport], pagination }`; rank is computed across the full class before page slicing. Students receive 403. |

Individual `progressReport`: `{ student: {_id,rollNumber,name,phone}, classId, sectionId, semester, monthKey, subjects: [{assignmentId,subject:{_id,name},total,totalMax,percentage,grade,marks}], overall: {total,totalMax,percentage,grade} }`. Class rows use this shape with `rank`.

## Attendance

Attendance statuses are exactly `Present` and `Absent`. Reason is optional and max 200 chars; saved reason is blank for Present records.

### Student attendance

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /student-attendance` | Teacher | `{ classId, sectionId, date, records: [{ studentId, status, reason? }] }`; ObjectIds, date `YYYY-MM-DD`; records non-empty, unique students, status enum. Every active student of that class-section must be included. Teacher must have a matching `attendanceAssignments` entry (403 otherwise); SubjectAllocation/Assignment is not used. | `201` new or `200` update; `{ attendance }`. |
| `GET /student-attendance?classId=&sectionId=&date=&monthKey=&page=&limit=` | Admin, Teacher | Optional IDs, date and/or month `YYYY-MM`, page ≥1, limit 1–100. Teacher must supply class and section and have an attendance assignment for it. If both date and monthKey are supplied, date takes precedence. | `200`, `{ attendance: [attendance], pagination }`. |
| `GET /student-attendance/:id` | Admin, Teacher | ObjectId param; teacher must have an attendance assignment for that class/section. | `200`, `{ attendance }`. |
| `GET /student-attendance/my?monthKey=` | Student | Required `YYYY-MM`. | `200`, `{ attendance: { monthKey,totalDays,totalPresent,totalAbsent,percentage,records:[{date,status,reason}] } }`. |
| `GET /student-attendance/summary?studentId=&monthKey=` | Admin, Teacher, Student | Required student ObjectId and `YYYY-MM`; student self only; teacher must have an attendance assignment for the student's class/section. | `200`, `{ attendance: { studentId,monthKey,totalDays,totalPresent,totalAbsent,percentage,absentDays:[{date,reason}] } }`. |

Attendance record shape: `{ _id, date, classId:{_id,name}, sectionId:{_id,name}, totalPresent, totalAbsent, takenByTeacher, records:[{student,status,reason}], ... }`. There is no delete endpoint.

### Teacher attendance

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `POST /teacher-attendance` | Admin | `{ date, records: [{ teacherId, status, reason? }] }`; date `YYYY-MM-DD`; non-empty unique teacher IDs; each teacher active; all active teachers required. | `201` new or `200` update; `{ attendance }`. |
| `GET /teacher-attendance?date=&monthKey=&page=&limit=` | Admin | Optional date or month `YYYY-MM`; cannot send both; page ≥1; limit 1–100. | `200`, `{ attendance: [attendance], pagination }`. |
| `GET /teacher-attendance/:id` | Admin | ObjectId param. | `200`, `{ attendance }`. |
| `GET /teacher-attendance/my?monthKey=` | Teacher | Required `YYYY-MM`. | `200`, `{ attendance: { monthKey,totalDays,totalPresent,totalAbsent,percentage,records:[{date,status,reason}] } }`. |
| `GET /teacher-attendance/summary?teacherId=&monthKey=` | Admin, Teacher | Required teacher ObjectId and `YYYY-MM`; teacher can request own only. | `200`, `{ attendance: { teacherId,monthKey,totalDays,totalPresent,totalAbsent,percentage,absentDays:[{date,reason}] } }`. |

Teacher attendance record shape: `{ _id, date, totalPresent, totalAbsent, takenByAdmin:{_id,name,email}, records:[{teacher,status,reason}], ... }`. There is no delete endpoint.

## Dashboards

All dashboard endpoints accept only optional `date` (`YYYY-MM-DD`) and `monthKey` (`YYYY-MM`) query fields. Defaults are today/current month in Asia/Kolkata. Unknown query parameters are rejected.

| Method and path | Access | Response |
|---|---|---|
| `GET /dashboard/admin` | Admin | `200`, `{ dashboard: { date, monthKey, counts:{totalStudents,totalTeachers,totalClasses,totalSubjects,totalAssignments,totalMarkSheets}, today:{studentAttendance:{total,present,absent,percentage,classesTaken},teacherAttendance:{total,present,absent,percentage,taken}}, month:{studentAttendance:{total,present,absent,percentage},teacherAttendance:{total,present,absent,percentage}} } }` |
| `GET /dashboard/teacher` | Teacher | `200`, `{ dashboard: { date, monthKey, counts:{myClasses,myAllocations,myAssignments}, today:{classesTaken,pendingToday}, month:{classesTaken}, myAttendance:{totalDays,totalPresent,totalAbsent,percentage} } }` |
| `GET /dashboard/student?monthKey=` | Student | `200`, `{ dashboard: { monthKey, student:{className,sectionName,rollNumber}, myAttendance:{totalDays,totalPresent,totalAbsent,percentage}, latestMarkSheet: object|null } }` |

## Health

`GET /health` is public and returns `{ success:true, message, timestamp, uptime, requestId }`.
