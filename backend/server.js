require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const db = require("./db");
const { fail, ApiError, detail } = require("./utils/http");

const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/users");
const roleRoutes = require("./routes/roles");
const permissionRoutes = require("./routes/permissions");

const app = express();

const allowedOrigins = (process.env.CORS_ORIGINS || "http://127.0.0.1:5500,http://localhost:5500")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, cb) {
      cb(null, !origin || allowedOrigins.includes(origin));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"],
    exposedHeaders: ["Location"],
  })
);
app.use(express.json({ limit: "100kb" }));

app.use("/api/v1", authRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/roles", roleRoutes);
app.use("/api/v1/permissions", permissionRoutes);

app.use((req, res) => {
  fail(404, "ENDPOINT_NOT_FOUND", `Không tìm thấy endpoint ${req.method} ${req.path}.`);
});

// Central error handler -> { error: { code, message, details? } }
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Lỗi máy chủ nội bộ.";
  let details;

  if (err instanceof ApiError) {
    ({ status, code, message, details } = err);
  } else if (err.type === "entity.parse.failed") {
    status = 400; code = "MALFORMED_JSON"; message = "Nội dung JSON không hợp lệ.";
  } else if (err.type === "entity.too.large") {
    status = 400; code = "VALIDATION_ERROR"; message = "Nội dung yêu cầu quá lớn.";
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400; code = "VALIDATION_ERROR"; message = "Dữ liệu không hợp lệ.";
    details = Object.values(err.errors).map((e) => detail(e.path, e.kind === "required" ? "REQUIRED" : "INVALID_VALUE", e.message));
  } else if (err.code === 11000) {
    status = 409;
    if (err.keyPattern && err.keyPattern.code) { code = "ROLE_CODE_EXISTS"; message = "Mã vai trò đã tồn tại."; }
    else { code = "EMAIL_ALREADY_EXISTS"; message = "Email đã tồn tại."; }
  } else {
    console.error(err);
  }
  const error = { code, message };
  if (details) error.details = details;
  res.status(status).json({ error });
});

async function start() {
  await db.connect();
  if (db.isMemoryMode()) {
    const User = require("./models/User");
    if ((await User.countDocuments()) === 0) {
      console.log("[db] empty in-memory database -> seeding");
      await require("./seed").seed();
    }
  }
  const port = Number(process.env.PORT) || 3001;
  const server = app.listen(port, () => console.log(`API listening on http://localhost:${port}/api/v1`));
  const shutdown = async () => {
    server.close();
    await db.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (require.main === module) {
  start().catch((err) => {
    console.error("Failed to start:", err);
    process.exit(1);
  });
}

module.exports = { app, start };
