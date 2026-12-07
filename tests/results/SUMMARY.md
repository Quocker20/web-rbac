# Test summary - RBAC exercise (IT4409)

Run: `cd tests && npm install && npm test` (fresh in-memory MongoDB seeded per run, backend on :3001) and `npm run test:ui`.
Artifacts: `results/newman-output.txt`, `newman-report.json`, `newman-report.html`, `ui-check-output.txt`, `screenshots/`.

## Postman / newman (tests/RBAC.postman_collection.json, env: RBAC.postman_environment.json)
51 requests (T01-T24 + setup + extra Step-1 checks), 140 assertions, **0 failed**. Every request asserts status and `error.code` (or `details[].issue` where the spec defines it).

| # | Expected (spec 8.1) | Actual | Pass |
|---|---|---|---|
| T01 | GET /users no token -> 401 UNAUTHENTICATED | 401 UNAUTHENTICATED | yes |
| T02 | member GET /users -> 403 FORBIDDEN | 403 FORBIDDEN | yes |
| T03 | auditor ?page=2&limit=3&sort=fullName -> 200, correct meta | 200, page=2, limit=3, totalPages=ceil(total/3), 3 items | yes |
| T04 | auditor ?q=nguyen&status=active -> only matches | 200, >=1 result, all match q + active (fixture "Nguyen Van Setup" created in setup, since seed names carry diacritics) | yes |
| T05 | ?limit=500 -> 400 INVALID_QUERY_PARAMETER | 400 INVALID_QUERY_PARAMETER + details | yes |
| T06 | user-manager POST /users -> 201, Location, no passwordHash | 201, Location=/api/v1/users/<id>, default role member, no hash | yes |
| T07 | duplicate email -> 409 EMAIL_ALREADY_EXISTS | 409 EMAIL_ALREADY_EXISTS | yes |
| T08 | password "123" -> 400, issue WEAK_PASSWORD | 400 VALIDATION_ERROR, password: WEAK_PASSWORD | yes |
| T09 | roleIds [super-admin] -> 403 PRIVILEGE_ESCALATION | 403 PRIVILEGE_ESCALATION | yes |
| T10 | PATCH phone -> 200, other fields unchanged | 200, only phone changed | yes |
| T11 | PATCH {roles} -> 400 FIELD_NOT_ALLOWED | 400 VALIDATION_ERROR, roles: FIELD_NOT_ALLOWED | yes |
| T12 | PATCH self status locked -> 403 SELF_ACTION_FORBIDDEN | 403 SELF_ACTION_FORBIDDEN | yes |
| T13 | PUT role auditor twice -> 204, 204, no duplicate | 204, 204, auditor appears once (GET roles) | yes |
| T14 | PUT role super-admin -> 403 PRIVILEGE_ESCALATION | 403 PRIVILEGE_ESCALATION | yes |
| T15 | remove user-manager role, A's OLD token -> 403 at once | 200 before, 204 removal, then 403 FORBIDDEN | yes |
| T16 | user-manager DELETE user -> 403 FORBIDDEN | 403 FORBIDDEN | yes |
| T17 | super-admin DELETE -> 204; GET 404; login 401 | 204; 404 USER_NOT_FOUND; 401 INVALID_CREDENTIALS | yes |
| T18 | GET /users/abc -> 404 USER_NOT_FOUND | 404 USER_NOT_FOUND | yes |
| T19 | duplicate role code -> 409 ROLE_CODE_EXISTS | 409 ROLE_CODE_EXISTS | yes |
| T20 | PUT member permissions -> 409 SYSTEM_ROLE_PROTECTED | 409 SYSTEM_ROLE_PROTECTED | yes |
| T21 | DELETE role in use (tro-giang) -> 409 ROLE_IN_USE | 409 ROLE_IN_USE | yes |
| T22 | permissions "users:fly" -> 400 PERMISSION_NOT_FOUND | 400 PERMISSION_NOT_FOUND | yes |
| T23 | member + X-User-Role: admin -> still 403 | 403 FORBIDDEN | yes |
| T24 | malformed JSON -> 400 MALFORMED_JSON | 400 MALFORMED_JSON | yes |

Extra (8.2): wrong password / unknown email -> 401 same message; missing password -> 400 REQUIRED; grantType UNSUPPORTED; /me without header 401 UNAUTHENTICATED; tampered token 401 INVALID_TOKEN; /me valid has 10 sorted permissions and no passwordHash; locked login 403 ACCOUNT_LOCKED; unknown endpoint 404 ENDPOINT_NOT_FOUND; GET /permissions 200. All pass.

Spec notes: "FIELD_NOT_ALLOWED" and "WEAK_PASSWORD" are `details[].issue` values under `error.code = VALIDATION_ERROR` (per REQUIREMENTS section 3/4); tests assert that. T17 "login -> 401": backend returns 401 INVALID_CREDENTIALS (deleted users excluded from lookup).

## Frontend / security checks (Playwright chromium, `npm run test:ui`): 44/44 pass
Frontend served on http://127.0.0.1:5500 (tiny node static server), backend :3001, logged in as each role.
- super-admin: 3 tabs, + Thêm người dùng, Vai trò, Xóa buttons; own row "(bạn)" with Khóa/Xóa disabled; roles tab with + Thêm vai trò, no Xóa on system roles, Sửa/Xóa on custom role; create + delete custom role; in-use role delete -> 409 toast; system-role modal fully disabled; permissions grouped by resource.
- user-manager: no Xóa; has Vai trò + Thêm; own Khóa disabled; assign modal disables super-admin ("vượt quyền của bạn"), saved role badge updates; own role cannot be unticked ("không thể tự gỡ"); roles tab has no add/edit/delete.
- auditor: read-only (no action buttons). member: only "Hồ sơ của tôi", empty permission message.
- Pagination (5/10/20, continuous STT, Prev/Next disabled at ends), debounced search, FE validation errors (3 fields), server duplicate email shown under Email.
- Authorization: Bearer on every API request; removing the token from sessionStorage then acting returns to login with the expiry message.
- Security (S16): member `fetch POST /users` from page console -> 403 FORBIDDEN (`results/S16_member_console_fetch.txt`).
- Mobile 375px: no page-level horizontal overflow, table-wrap scrolls, buttons >= 44x44, modal 95% width.

## Screenshots (results/screenshots/)
S02 login, S03 wrong password, S04 login ok (+S04b profile, S04c session expired), S05 user-manager (+S05b auditor), S06 member, S07 list+pagination (+S07b search), S08 add-user modal duplicate email, S09 assign modal over-privilege (+S09b after save), S10 roles page (+S10b edit modal), S11 ROLE_IN_USE toast, S14 mobile (+S14b modal).

## Bugs fixed
1. `frontend/index.html:101-104` - on a non-login 401 the interceptor cleared the token and fired `auth:expired`, but the Users page `catch` then overwrote the expiry toast with the raw server message ("Thiếu hoặc sai định dạng Authorization..."). The normalized error message is now set to the expiry message so the required text "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." is shown.
2. `backend/db.js:22` - added optional `MONGO_DATA_DIR` env var (memory mode) so test runs use a fresh temp data dir (not a spec change; default unchanged).
No backend spec violations found.

## Not verified
- S00 (diagram), S01/S02 (host dashboard/Atlas), S12 (preflight headers in DevTools), S13 (DevTools Authorization header), S15 (Postman Runner GUI - newman used instead), S17-S19 (code experiments, two-window revoke), online deployment, 5.5 measurements, real MongoDB/Atlas (only mongodb-memory-server tested).
- OPTIONS preflight success was not inspected directly (Playwright does not expose CORS preflight); PATCH/DELETE/PUT requests from the browser succeeded, which implies it passed.
- Token expiry (TOKEN_EXPIRED) not tested.
