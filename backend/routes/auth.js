const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { authenticate, jwtSecret } = require("../middleware/auth");
const { fail, detail, bodyObject, userView } = require("../utils/http");

const router = express.Router();
const BAD_LOGIN = "Email hoặc mật khẩu không đúng.";
// Used to equalize timing when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync("dummy-password", 10);

// A1 - POST /auth/tokens
router.post("/auth/tokens", async (req, res) => {
  const body = bodyObject(req);
  const details = [];
  if (body.grantType === undefined) details.push(detail("grantType", "REQUIRED", "Thiếu grantType."));
  else if (body.grantType !== "password") details.push(detail("grantType", "UNSUPPORTED", "Chỉ hỗ trợ grantType = 'password'."));
  for (const f of ["email", "password"]) {
    if (body[f] === undefined || body[f] === null || body[f] === "") details.push(detail(f, "REQUIRED", `Thiếu ${f}.`));
    else if (typeof body[f] !== "string") details.push(detail(f, "INVALID_TYPE", `${f} phải là chuỗi.`));
  }
  if (details.length) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);

  const user = await User.findOne({
    email: body.email.trim().toLowerCase(),
    status: { $ne: "deleted" },
  }).select("+passwordHash");
  const ok = await bcrypt.compare(body.password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) fail(401, "INVALID_CREDENTIALS", BAD_LOGIN);
  if (user.status === "locked") fail(403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa.");

  user.lastLoginAt = new Date();
  await user.save();

  const expiresIn = Number(process.env.ACCESS_TOKEN_TTL) || 3600;
  const accessToken = jwt.sign({}, jwtSecret(), { subject: String(user._id), expiresIn });
  res.set("Cache-Control", "no-store");
  res.status(200).json({ tokenType: "Bearer", accessToken, expiresIn });
});

// M1 - GET /me
router.get("/me", authenticate, async (req, res) => {
  res.json({ ...userView(req.user), permissions: req.permissions });
});

module.exports = router;
