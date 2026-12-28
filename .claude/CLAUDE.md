# suffah-model-school-api — CLAUDE.md

## Project Overview

REST API backend for **SUFFAH MODEL SCHOOL** — a school management system covering students, teachers, subject allocation, Lessons and lesson marks, attendance, formative/semester reports and role-based dashboards. Consumed by a Nuxt 4 + Pinia + Tailwind PWA (separate repo).

Stack: Node.js + Express 4 + MongoDB (Mongoose 8) + **Zod v4** for validation. No TypeScript. CommonJS modules. Path alias `@/` → `src/` (via `module-alias`, see `_moduleAliases` in package.json).

Spec files in `.claude/` (read before changing models, permissions or business rules):
- `suffa.context.md` — domain + backend spec. Part A: roles, permission table, data model, Lesson/mark rules, flows, API contract. Part B: structure, auth flow, conventions, endpoint reference, env.
- `suffa.api.md` — frontend-facing reference for mounted API endpoints, requests, validation, and responses.

When you change behaviour, models or endpoints, update the matching spec file(s) too.

## Project Structure

```
src/
├── app.js                  # Middleware order, route mounting
├── server.js               # HTTP server, DB connection, signal handlers
├── config/db.js            # Mongoose connection
├── middlewares/
│   ├── asyncHandler.middleware.js    # Wraps async handlers, forwards errors
│   ├── auth.middleware.js            # isAuthenticatedUser (cookie `token`), authorizeRoles(...roles)
│   ├── error.middleware.js           # Global error handler
│   ├── httpLogger.middleware.js      # pino-http logger
│   ├── rateLimiter.middleware.js     # authLimiter, forgotPasswordLimiter, resetPasswordLimiter, refreshLimiter
│   ├── requestId.middleware.js       # UUID on req.id
│   └── validate.middleware.js        # Zod validation: validate(schema, 'body'|'query'|'params')
├── modules/                # One folder per resource: *.model / *.validator / *.controller / *.routes (+ *.helper)
│   ├── auth/               # Login, logout, refresh, forgot/reset password (link + OTP). No model.
│   ├── users/              # User model, /me, change password, admin create user (+ profile)
│   ├── categories/ classes/ sections/ subjects/
│   ├── teachers/ students/ # Profile collections linked to users via userId
│   ├── subjectAllocations/ # Long-term: subject + class + sections + semesters + main teacher
│   ├── lessons/            # Scoped Lesson definitions and category snapshots
│   ├── lessonMarks/        # Bulk upsert + merged Lesson-mark screen
│   ├── progressReports/    # Formative and FA/SA calculations
│   ├── semesterReports/    # Saved remarks/achievements and PDF reports
│   ├── studentAttendance/  # Teacher takes; admin/teacher/student view
│   ├── teacherAttendance/  # Admin takes; teacher views own
│   └── dashboard/          # admin / teacher / student dashboards
├── utils/                  # apiError, apiResponse, sanitize, paginate, logger, cloudinary,
│                           # checkMagicBytes, cookieOptions, sendToken, sendEmail, sendOtp
└── views/                  # Handlebars email templates (email.hbs, otp.hbs)
seeds/
├── seed.dev.js             # WIPES users/categories/subjects/classes/sections, seeds admin + sample data
└── seed.prod.js
```

## Roles & Auth

- Roles (lowercase only): `admin`, `teacher`, `student` (student = parent login; same account).
- **Central User + Profile pattern**: name/phone/email/password live ONLY in `users`. `teachers` / `students` hold profile fields and link by `userId` (= JWT `id`). Admin has no profile. Never duplicate name/phone/email into profiles; use `populate('userId', 'name phone email')`.
- Login ID is **phone** (normalized to 10-digit Indian mobile). Email is required + unique but never used for login.
- Create `users` + profile in ONE Mongoose transaction. Never hard-delete users. **Inactive** (`isActive: false`, via `PATCH /:id/status`, still visible to admin) and **deleted** (`isDeleted: true` + `deletedAt` + `deletedBy`, via `DELETE`, hidden, restorable) are separate states — see Domain Rules.
- Tokens: access (15m, `JWT_SECRET`, payload `{ id, role }`) in cookie `token`; refresh (7d, `JWT_REFRESH_SECRET`, payload `{ id, role, version }`) in cookie `refreshToken`. HttpOnly, set by `sendToken`. Logout / password change increments `refreshTokenVersion`, invalidating old refresh tokens.
- Login lockout: `LOGIN_MAX_ATTEMPTS` (5) failures → locked `LOGIN_LOCK_MINUTES` (15).
- There is **no self-registration**; admin creates users via `POST /users`. Passwords are sent as plaintext over HTTPS.
- `req.user` is set by `isAuthenticatedUser` (`_id, name, email, phone, role, avatar, createdAt, isActive`); permission checks use `req.user.role`. Look up profiles with `Teacher/Student.findOne({ userId: req.user._id })`.

## API Routes

All prefixed `/api/v1`. Health check: `GET /health` (unprefixed). Every route except the public auth ones requires `isAuthenticatedUser`.

| Group | Routes | Roles |
|-------|--------|-------|
| `/auth` | `POST /login`, `/forgot-password`, `/forgot-password/otp`, `/verify-otp`, `/password/reset/otp`, `/password/reset/:token`, `/refresh-token` | public (rate-limited) |
| `/auth` | `POST /logout` | any logged-in |
| `/users` | `GET /me`, `PATCH /me/password` | any logged-in |
| `/users` | `POST /` (creates user + teacher/student profile) | admin |
| `/categories` `/classes` `/sections` `/subjects` | `GET /`, `GET /:id` | admin, teacher |
| same | `POST /`, `PATCH /:id`, `DELETE /:id` | admin |
| `/teachers` | `PATCH /:id`, `PATCH /:id/status`, `DELETE /:id` (soft), `POST /:id/restore` | admin |
| `/teachers` | `GET /me/attendance-classes` | teacher |
| `/teachers` | `GET /` (`?status=active\|inactive\|all&page=&limit=`; teachers see active only), `GET /:id` | admin, teacher |
| `/students` | `GET /` (`?classId=&sectionId=&status=&page=&limit=`; teachers see active only) | admin, teacher |
| `/students` | `GET /:id` | admin, teacher, student |
| `/students` | `PATCH /:id`, `PATCH /:id/status`, `DELETE /:id` (soft), `POST /:id/restore` | admin |
| `/subject-allocations` | `POST /`, `PATCH /:id`, `DELETE /:id` | admin |
| `/subject-allocations` | `GET /`, `GET /:id` | admin, teacher |
| `/lessons` | `POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `DELETE /:id` | admin, allocated teacher |
| `/lesson-marks` | `GET /merged`, `POST /bulk`, `GET /suggest` | admin, teacher |
| `/progress-reports` | `GET /formative`, `GET /fa-semester` | admin, teacher |
| `/semester-reports` | `GET /`, `POST /`, `GET /pdf` | admin, class teacher |
| `/student-attendance` | `POST /` (upsert) | teacher |
| `/student-attendance` | `GET /`, `GET /:id` | admin, teacher |
| `/student-attendance` | `GET /summary` | admin, teacher, student |
| `/student-attendance` | `GET /my` | student |
| `/teacher-attendance` | `POST /`, `GET /`, `GET /:id` | admin |
| `/teacher-attendance` | `GET /summary` | admin, teacher |
| `/teacher-attendance` | `GET /my` | teacher |
| `/dashboard` | `GET /admin`, `/teacher`, `/student` | matching role |

Declare static paths (`/my`, `/summary`, `/class`, `/bulk`) before `/:id` routes.

## Domain Rules (see suffa.context.md for full detail)

- **SubjectAllocation** authorizes who teaches a subject in each class/section/semester; it is separate from the Lesson scope.
- **Lesson**: subject + 1–6 order + semester + academic year + calendar month + class/section scope + category snapshots. Empty `classIds` means all classes; empty `sectionIds` means all sections of selected classes.
- **LessonMark**: one record per student per Lesson; category marks are a map keyed by category ID. `total` and `status` are backend-computed. Marks are history — never delete.
- **Semester stages**: Semester 1 uses FA1/FA2/SA1; Semester 2 uses FA3/FA4/SA2. FA stages scale lesson totals to 10; SA stages scale to 30; aggregate max is 50.
- **Attendance access**: teachers take/view student attendance only for class+sections in their `Teacher.attendanceAssignments` (admin-set via `PATCH /teachers/:id`); SubjectAllocation is not used. Write body is `classId, sectionId, date, records`.
- **Attendance**: one doc per class+section+day (student) or per day (teacher); `date` is a `"YYYY-MM-DD"` string; status `Present`/`Absent` (capitalized), default Present; totals computed.
- **Soft delete only** via the shared plugin `src/utils/softDelete.plugin.js` (User, categories, classes, sections, subjects, allocations, Lessons). Call `doc.softDelete(req.user.id)` — never set `isActive = false` by hand. It sets `isDeleted/deletedAt/deletedBy` and `isActive=false`; `restore()` clears them (stays inactive). Deleted rows are hidden by a default query scope; opt in with `.setOptions({ withDeleted: true })` / populate `options: { withDeleted: true }` — **history views must do this** so old records keep deleted names. Unique indexes are partial on `isDeleted: false`. Active counts use `userId?.isActive === true`.
- These fields are not universal: `Teacher`/`Student` profile documents have neither `isActive` nor soft-delete fields; their linked `User` owns that state. `LessonMark`, `StudentAttendance`, `TeacherAttendance`, and `SemesterReport` have neither. Do not add these fields or filters to those models without a domain requirement.
- Block delete if the record is referenced (for example, a Lesson with existing marks) and tell the user to deactivate instead. Dropdown/list queries for new entries filter `isActive: true`.
- Existing DBs: run `node seeds/migrate.softDelete.js` once before deploying this change.

## Key Conventions

- **Errors**: `throw new ApiError(message, statusCode)` in handlers; wrap handlers with `asyncHandlerMiddleware`.
- **Responses**: always `return ApiResponse.send(res, status, data, message)` → `{ success, statusCode, data, message }`. Never `res.json(...)` directly.
- **Never return raw Mongoose docs** for users/profiles; use helpers in `utils/sanitize.js` (`sanitizeUser`, `mergeUserProfile`, …). Never expose password, lock fields, reset tokens/OTP, `refreshTokenVersion`.
- **Validation**: **Zod v4 only** (no Joi/express-validator). Schemas in `*.validator.js` next to the module; use `validate(schema, target)`. Use v4 syntax: `z.string({ error: ... })` / `error: (issue) => ...`, `ctx.addIssue({ code: 'custom', ... })` — never `required_error`, `invalid_type_error`, `errorMap`, `z.ZodIssueCode`. `rollNo` is a string. Block `dateOfBirth: null` (would coerce to 1970).
- **Auth guard**: `isAuthenticatedUser` then `authorizeRoles('admin', ...)` per route.
- **Logging**: use `utils/logger.js` (pino); no `console.log` in request paths (seed scripts excepted).
- **Pagination**: use `utils/paginate.js`; list endpoints take `page`/`limit` (limit max 100).
- **Security middleware order** (app.js): logger → helmet → CORS (credentials, origins from `LOCALHOST`/`FRONTEND_URL`) → cookie-parser → JSON (100kb) → mongo-sanitize → routes → 404 → error handler.
- Mongoose model name for users is `User`; every `ref` to users is `'User'` (there is no `Auth` model).

## Environment Variables

See `.env.example`:

```
APP_NAME PORT NODE_ENV LOG_LEVEL API_KEY MONGO_URI
FRONTEND_URL LOCALHOST
JWT_SECRET JWT_EXPIRATION COOKIE_EXPIRATION            # minutes (default 15)
JWT_REFRESH_SECRET JWT_REFRESH_EXPIRATION COOKIE_REFRESH_EXPIRATION   # days (default 7)
PASSWORD_ENCRYPTION_KEY PASSWORD_EXPIRE OTP_EXPIRE     # expiries in minutes (default 10)
LOGIN_LOCK_MINUTES LOGIN_MAX_ATTEMPTS
CLOUDINARY_NAME CLOUDINARY_API_KEY CLOUDINARY_API_SECRET CLOUDINARY_FOLDER_NAME
CLOUDINARY_IMAGE_WIDTH CLOUDINARY_IMAGE_HEIGHT CLOUDINARY_BANNER_WIDTH CLOUDINARY_BANNER_HEIGHT
SMTP_MAIL BREVO_API_KEY                                 # Brevo transactional email / OTP
```

`API_KEY` and `PASSWORD_ENCRYPTION_KEY` are declared but no active middleware currently enforces them.

## Development

```bash
npm install
npm run dev         # nodemon src/server.js (watches .js, .hbs)
npm start           # production
npm run seed:dev    # DESTRUCTIVE: wipes users/categories/subjects/classes/sections, seeds admin 9988776655 / Admin@123
npm run seed:prod
```

No test or lint scripts are configured. Node >= 18.
