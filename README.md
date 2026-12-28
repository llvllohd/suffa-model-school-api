# Suffah Model School API

Backend REST API for **SUFFAH MODEL SCHOOL** — a school management system for students, teachers, subject allocation, lesson marks, attendance, formative reports and semester reports.

Built with Node.js, Express and MongoDB. The companion frontend is a Nuxt 4 PWA.

## Features

- Phone + password login with JWT access token (15m) and rotating refresh token (7d), both in HttpOnly cookies
- Refresh-token versioning: logout or password change invalidates old refresh tokens
- Account lockout after repeated failed logins (default 5 attempts, 15 min)
- Forgot/reset password by email link or OTP (Brevo)
- Role-based access: `admin`, `teacher`, `student` (parent shares the student login)
- Central User + Profile model: one login per person, with teacher/student profiles linked by `userId`
- Master data: classes, sections, subjects, mark categories
- Long-term **subject allocations** authorize subject, class, section and semester teaching
- Scoped **Lessons** with 1–6 lesson order, academic year, calendar month, class/section scope and category/time-guide snapshots
- Bulk **LessonMark** entry per student per lesson, with backend-computed totals and status
- Formative FA1/FA2/FA3/FA4 and semester FA/SA calculations
- Stored semester remarks/achievements and semester report PDF generation
- Student attendance (class/section/day) and teacher attendance (day), plus summaries
- Role-specific dashboards (admin, teacher, student)
- Soft delete for master data, with delete blocked when records are in use
- Zod v4 request validation, pino logging, rate limiting, helmet, NoSQL-injection sanitization

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js >= 18 |
| Framework | Express 4 |
| Database | MongoDB + Mongoose 8 |
| Auth | jsonwebtoken, bcryptjs (12 rounds), cookie-parser |
| Validation | Zod v4 |
| Email | Brevo (`sib-api-v3-sdk`) + Handlebars templates |
| Logging | pino + pino-http |
| Security | helmet, cors, express-rate-limit, express-mongo-sanitize |

## Getting Started

```bash
npm install
cp .env.example .env     # fill in values
npm run dev              # development (nodemon)
npm start                # production
```

Seed data:

```bash
npm run seed:dev   # WARNING: wipes users, profiles, attendance, marks, allocations and master data
npm run seed:prod
```

The dev seed creates an admin (`9988776655` / `Admin@123`) and a demo teacher (`8888888888` / `Teacher@123`). Change these outside local development.

The prod seed is additive and safe to run repeatedly. Its admin defaults can be overridden with `ADMIN_SEED_PHONE`, `ADMIN_SEED_EMAIL`, and `ADMIN_SEED_PASSWORD`.

### Environment variables

See [.env.example](.env.example). Key groups:

| Group | Variables |
|-------|-----------|
| App | `APP_NAME`, `PORT`, `NODE_ENV`, `LOG_LEVEL`, `MONGO_URI`, `API_KEY` |
| CORS | `FRONTEND_URL`, `LOCALHOST` |
| JWT / cookies | `JWT_SECRET`, `JWT_EXPIRATION`, `COOKIE_EXPIRATION` (minutes), `JWT_REFRESH_SECRET`, `JWT_REFRESH_EXPIRATION`, `COOKIE_REFRESH_EXPIRATION` (days) |
| Password / OTP | `PASSWORD_ENCRYPTION_KEY`, `PASSWORD_EXPIRE`, `OTP_EXPIRE` (minutes) |
| Login lock | `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES` |
| Cloudinary | `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_FOLDER_NAME`, image/banner width and height |
| Email | `SMTP_MAIL`, `BREVO_API_KEY` |

## Response Format

All responses use the same envelope:

```json
{ "success": true, "statusCode": 200, "data": { }, "message": "Success" }
```

Errors return `success: false` with an appropriate status code and message. Validation errors report one message per field.

## API Reference

Base path: `/api/v1`. Health check: `GET /health`.

Authentication is via the `token` cookie set at login. "Own" means the caller only sees or changes their own records.

### Auth

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/auth/login` | - | Login with phone + password, sets cookies |
| POST | `/auth/logout` | any | Clear cookies, invalidate refresh tokens |
| POST | `/auth/refresh-token` | - | Rotate access + refresh tokens |
| POST | `/auth/forgot-password` | - | Send reset link by email |
| POST | `/auth/password/reset/:token` | - | Reset password via emailed token |
| POST | `/auth/forgot-password/otp` | - | Send reset OTP by email |
| POST | `/auth/verify-otp` | - | Verify OTP |
| POST | `/auth/password/reset/otp` | - | Reset password using OTP |

### Users

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/users/me` | any | Own user + profile |
| PATCH | `/users/me/password` | any | Change own password |
| POST | `/users` | admin | Create an admin, teacher or student (with profile) |

There is no public registration; the admin creates all accounts.

Account status and soft-delete fields live on `User`, not on the `Teacher` or `Student` profile documents. Soft-delete fields are also used by classes, sections, categories, subjects, subject allocations, and Lessons. Lesson marks and attendance records are historical records and do not have `isActive` or soft-delete fields.

### Master data

`categories`, `classes`, `sections` and `subjects` share the same shape:

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/{resource}` | admin, teacher | List |
| GET | `/{resource}/:id` | admin, teacher | Get one |
| POST | `/{resource}` | admin | Create |
| PATCH | `/{resource}/:id` | admin | Update |
| DELETE | `/{resource}/:id` | admin | Soft delete (blocked if in use) |

### Teachers and students

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/teachers` | admin, teacher | Paginated list (`page`, `limit`, `status`; teachers see active only) |
| GET | `/teachers/:id` | admin, teacher | Get teacher |
| PATCH | `/teachers/:id` | admin | Update teacher |
| PATCH | `/teachers/:id/status` | admin | Activate or deactivate teacher |
| DELETE | `/teachers/:id` | admin | Soft-delete teacher |
| POST | `/teachers/:id/restore` | admin | Restore soft-deleted teacher (inactive until reactivated) |
| GET | `/students` | admin, teacher | Paginated list (`page`, `limit`, `classId`, `sectionId`, `status`; teachers see active only) |
| GET | `/students/:id` | admin, teacher, student (own) | Get student |
| PATCH | `/students/:id` | admin | Update student |
| PATCH | `/students/:id/status` | admin | Activate or deactivate student |
| DELETE | `/students/:id` | admin | Soft-delete student |
| POST | `/students/:id/restore` | admin | Restore soft-deleted student (inactive until reactivated) |

### Subject allocations

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/subject-allocations` | admin | Allocate subject + class + sections + semesters to a main teacher |
| GET | `/subject-allocations` | admin, teacher | List allocations |
| GET | `/subject-allocations/:id` | admin, teacher | Get allocation |
| PATCH | `/subject-allocations/:id` | admin | Update allocation |
| DELETE | `/subject-allocations/:id` | admin | Delete (blocked if Lessons or other records remain) |

### Lessons and marks

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/lessons` | admin, teacher | Paginated Lessons, with optional subject/semester/month/year/class/section filters |
| GET | `/lessons/:id` | admin, teacher | Get one Lesson |
| POST | `/lessons` | admin, teacher (allocated scope) | Create Lesson with class/section scope and categories |
| PATCH | `/lessons/:id` | admin, teacher (allocated scope) | Update Lesson; locked fields cannot change after marks exist |
| DELETE | `/lessons/:id` | admin, teacher (allocated scope) | Soft-delete Lesson; blocked if marks exist |
| GET | `/lesson-marks/merged` | admin, teacher | Get students and their marks for one Lesson/class/section |
| POST | `/lesson-marks/bulk` | admin, teacher | Bulk upsert category marks for many students |
| GET | `/lesson-marks/suggest` | admin, teacher | Suggest marks from a Lesson time guide |
| GET | `/progress-reports/formative` | admin, teacher | Category-wise 10/10 formative report for a stage |
| GET | `/progress-reports/fa-semester` | admin, teacher | Read-only FA/SA stage calculation for one subject/student |
| GET | `/semester-reports` | admin, class teacher | Get a semester parent report |
| POST | `/semester-reports` | admin, class teacher | Save remarks, achievements and draft/final status |
| GET | `/semester-reports/pdf` | admin, class teacher | Download the semester report PDF |

### Attendance

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/student-attendance` | teacher | Take/update a class-section's daily attendance |
| GET | `/student-attendance` | admin, teacher | List records |
| GET | `/student-attendance/:id` | admin, teacher | Get record |
| GET | `/student-attendance/summary` | admin, teacher, student | Attendance summary |
| GET | `/student-attendance/my` | student | Own attendance |
| POST | `/teacher-attendance` | admin | Take/update daily teacher attendance |
| GET | `/teacher-attendance` | admin | List records |
| GET | `/teacher-attendance/:id` | admin | Get record |
| GET | `/teacher-attendance/summary` | admin, teacher | Attendance summary |
| GET | `/teacher-attendance/my` | teacher | Own attendance |

### Dashboard

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/dashboard/admin` | admin | School-wide overview |
| GET | `/dashboard/teacher` | teacher | Own allocations, Lessons and classes |
| GET | `/dashboard/student` | student | Own attendance and latest Lesson mark |

## Project Structure

```
src/
├── app.js, server.js
├── config/          # DB connection
├── middlewares/     # auth, validation, rate limiting, logging, errors
├── modules/         # one folder per resource: model, validator, controller, routes
├── utils/           # ApiError, ApiResponse, sanitizers, pagination, email/OTP, tokens
└── views/           # Handlebars email templates
seeds/               # seed.dev.js, seed.prod.js
.claude/suffa.context.md  # Domain + backend spec
.claude/suffa.api.md      # Frontend-facing mounted API contract
```

## Notes

- `API_KEY` and `PASSWORD_ENCRYPTION_KEY` are defined in `.env.example` but not currently enforced by any middleware.
- No test or lint scripts are configured yet.

## License

UNLICENSED — private project.
