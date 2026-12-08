# RBAC Fullstack (IT4409) - Quản lý người dùng và phân quyền

Backend: Node.js, Express 5, MongoDB, Mongoose, bcryptjs, jsonwebtoken. Frontend: single-file React 18 + Axios via CDN.

## Online

- App: https://www.anhvanhxy.id.vn/backend-assignment/
- API: https://web-rbac-api.vercel.app/api/v1
- On Vercel the backend needs `MONGODB_URI`; an empty database is seeded on first request.

## Setup
```bash
cd backend
npm install
cp .env.example .env     # then edit values
```
`.env`: `PORT=3001`, `MONGODB_URI`, `JWT_SECRET`, `ACCESS_TOKEN_TTL=3600`, `CORS_ORIGINS=http://127.0.0.1:5500,http://localhost:5500`.

### Database
- **Real MongoDB (primary):** set `MONGODB_URI` (e.g. `mongodb://127.0.0.1:27017/it4409_rbac` or an Atlas `mongodb+srv://...` URI). `MONGO_URI` is accepted as an alias.
- **Dev convenience (no MongoDB install):** leave `MONGODB_URI` unset or set it to `memory`. A `mongodb-memory-server` (devDependency; downloads a mongod binary on first run) starts with data persisted in `backend/.mongo-data/`. In this mode the server auto-seeds when the DB is empty. Do not run `npm run seed` while the server is running in this mode (the data folder is locked).

## Seed
```bash
npm run seed      # wipes Permission/Role/User collections then recreates them
```

## Run
```bash
npm start         # or: npm run dev   -> http://localhost:3001/api/v1
```
Frontend: serve `frontend/` over HTTP at `http://127.0.0.1:5500` (e.g. VS Code Live Server; `file://` is blocked by CORS). Change only `API_BASE` in `frontend/index.html` to point at another backend.

## Seeded accounts
| Email | Role | Password |
|---|---|---|
| 20225000@sis.hust.edu.vn | super-admin | Admin@2026 |
| 20225001@sis.hust.edu.vn | user-manager | Manager@2026 |
| 20225002@sis.hust.edu.vn | auditor | Auditor@2026 |
| 20225003@sis.hust.edu.vn | member | Member@2026 |
| 20225004@sis.hust.edu.vn | member + tro-giang (custom) | Member@2026 |
| gv.admin / gv.manager / gv.auditor / gv.member @sis.hust.edu.vn | lecturer accounts | Admin@2026 / Manager@2026 / Auditor@2026 / Member@2026 |

Replace the names/emails in `backend/seed.js` with your own student data.

## Endpoints (base `/api/v1`)
| Method | URI | Permission |
|---|---|---|
| POST | /auth/tokens | public |
| GET | /me | logged in |
| GET / POST | /users | users:read / users:create |
| GET / PATCH / DELETE | /users/:userId | users:read / users:update / users:delete |
| GET | /users/:userId/roles | users:read |
| PUT / DELETE | /users/:userId/roles/:roleId | roles:assign |
| GET / POST | /roles | roles:read / roles:create |
| GET / PATCH / DELETE | /roles/:roleId | roles:read / roles:update / roles:delete |
| GET / PUT | /roles/:roleId/permissions | roles:read / roles:update |
| GET | /permissions | permissions:read |
