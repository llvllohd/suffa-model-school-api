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

For these resources, list/detail responses include active records only. Create/update responses contain the resource object; delete responses have `data: null`. Stored model fields may include timestamps and soft-delete audit fields.

### Classes

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /classes` | Admin, Teacher | No query. | `200`, `{ classes: [class] }`, sorted by numeric-aware name. Each list item includes `sectionCount`. |
| `GET /classes/:id` | Admin, Teacher | `id` must be ObjectId. | `200`, `{ class }`. |
| `POST /classes` | Admin | `{ name, description? }`; name 1–50 chars; description ≤200 chars (empty string clears). | `201`, `{ class }`. |
| `PATCH /classes/:id` | Admin | `{ name?, description? }`; at least one field. | `200`, `{ class }`. |
| `DELETE /classes/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if referenced by a section, student, allocation, or attendance. |

Class shape: `{ _id, name, description, isActive, sectionCount, ... }`. `sectionCount` is included in `GET /classes` and is the number of active sections for that class; it is not populated on create/update/detail responses.

### Sections

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /sections?classId=` | Admin, Teacher | Optional `classId` ObjectId; no other query keys. | `200`, `{ sections: [section] }`. Each list item includes `studentCount`. |
| `GET /sections/:id` | Admin, Teacher | ObjectId param. | `200`, `{ section }`. |
| `POST /sections` | Admin | `{ classId, name }`; class ObjectId, name 1–20 chars; class must be active. | `201`, `{ section }`. |
| `PATCH /sections/:id` | Admin | `{ name, classId? }`; `name` is required (1–20 chars), optional class ObjectId. | `200`, `{ section }`. |
| `DELETE /sections/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if referenced by a student or active allocation. |

Section shape: `{ _id, classId, name, isActive, studentCount, ... }`; list/detail may return `classId` as an ID, while populated contexts may return `{_id,name}`. `studentCount` is included in `GET /sections` and counts students assigned to that section; it is not populated on create/update/detail responses.

### Categories

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /categories` | Admin, Teacher | No query. | `200`, `{ categories: [category] }`. |
| `GET /categories/:id` | Admin, Teacher | ObjectId param. | `200`, `{ category }`. |
| `POST /categories` | Admin | `{ name }`; trimmed string, 2–50 chars. | `201`, `{ category }`. |
| `PATCH /categories/:id` | Admin | `{ name }`; same name validation. | `200`, `{ category }`. |
| `DELETE /categories/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 400 if used in a subject, assignment, or mark sheet. |

Category shape: `{ _id, name, isActive, ... }`.

### Subjects

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /subjects` | Admin, Teacher | No query. | `200`, `{ subjects: [subject] }`; includes active default categories populated with names. |
| `GET /subjects/:id` | Admin, Teacher | ObjectId param. | `200`, `{ subject }`. |
| `POST /subjects` | Admin | `{ name, defaultCategories? }`; name 2–50 chars. Defaults are up to 20 `{ categoryId, maxMarks, order? }` items. Category ID ObjectId; `maxMarks` integer 1–1000; `order` optional integer ≥1. Categories must be active; duplicate category/order rejected. | `201`, `{ subject }`. |
| `PATCH /subjects/:id` | Admin | `{ name?, defaultCategories? }`; at least one field. Empty array clears defaults; same item rules as create. | `200`, `{ subject }`. |
| `DELETE /subjects/:id` | Admin | ObjectId param; no body. | `200`, `data: null`; soft-deletes. Fails with HTTP 409 if an active allocation uses it. |

Subject shape: `{ _id, name, isActive, defaultCategories: [{ categoryId, maxMarks, order }], ... }`.

## Teachers and students

`status` is `active | inactive | all`; admin defaults to `all`, while teacher callers always see active users regardless of the supplied status. The profile IDs (`:id`) are Teacher/Student profile IDs, not User IDs. A soft-deleted linked User is hidden from normal lists/details and cannot log in. Pagination applies before returning the requested page, and the response includes pagination metadata.

### Teachers

| Method and path | Access | Request and validation | Success response |
|---|---|---|---|
| `GET /teachers?status=&search=&page=&limit=` | Admin, Teacher | `status` enum optional; optional trimmed `search` string (1–100 chars); `page` integer ≥1; `limit` 1–100. Unknown query keys rejected. | `200`, `{ teachers: [teacher], pagination, counts: { total, active, inactive } }`. |
| `GET /teachers/:id` | Admin, Teacher | ObjectId param. Teacher callers can view only their own active profile. | `200`, `{ teacher }`. |
| `PATCH /teachers/:id` | Admin | `{ name?, qualification?, dateOfBirth?, gender?, address? }`; at least one field. Name 2–50, qualification 1–100, date not future, gender `Male|Female`, address 1–500. Email, phone, password, and status are not accepted. | `200`, `{ teacher }`. |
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

Assignment shape includes `{ _id, allocation, semester, calendarMonth, monthLabel, academicYear, status, isActive, sharedUntil, subject, mainTeacher, sharedToTeacher, sharedBy, categoriesOverride, removedCategoryIds, effectiveCategories }`. `effectiveCategories` is sorted `{ categoryId, name, maxMarks, order }[]`; use it rather than subject defaults.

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
| `POST /student-attendance` | Teacher | `{ assignmentId, date, records: [{ studentId, status, reason? }] }`; assignment/student ObjectIds, date `YYYY-MM-DD`; records non-empty, unique students, status enum. Every active student in one allocation section must be included. Assignment access and active-student/class/section membership are checked. | `201` new or `200` update; `{ attendance }`. |
| `GET /student-attendance?classId=&sectionId=&date=&monthKey=&page=&limit=` | Admin, Teacher | Optional IDs, date and/or month `YYYY-MM`, page ≥1, limit 1–100. Teacher must supply class and section and be authorized for that class/section. If both date and monthKey are supplied, date takes precedence. | `200`, `{ attendance: [attendance], pagination }`. |
| `GET /student-attendance/:id` | Admin, Teacher | ObjectId param; teacher must teach or have valid shared access to that class/section. | `200`, `{ attendance }`. |
| `GET /student-attendance/my?monthKey=` | Student | Required `YYYY-MM`. | `200`, `{ attendance: { monthKey,totalDays,totalPresent,totalAbsent,percentage,records:[{date,status,reason}] } }`. |
| `GET /student-attendance/summary?studentId=&monthKey=` | Admin, Teacher, Student | Required student ObjectId and `YYYY-MM`; student self only; teacher must teach or have shared access to the student's class/section. | `200`, `{ attendance: { studentId,monthKey,totalDays,totalPresent,totalAbsent,percentage,absentDays:[{date,reason}] } }`. |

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

## Health and routes not mounted

`GET /health` is public and returns `{ success:true, message, timestamp, uptime, requestId }`.

`src/modules/upload/upload.routes.js` defines `POST /images` and `DELETE /images`, but `src/app.js` does not mount it. These are not available endpoints and must not be called by the frontend.
