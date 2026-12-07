const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { fail, isObjectId } = require("../utils/http");

function jwtSecret() {
  return process.env.JWT_SECRET || "dev-only-insecure-secret";
}

// Verifies the Bearer token, then re-reads user + roles from DB on EVERY request (BR-07).
// Authorization info is taken only from the token's `sub`; nothing from the client body/headers (BR-09).
async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (!token || scheme.toLowerCase() !== "bearer") {
    fail(401, "UNAUTHENTICATED", "Thiếu hoặc sai định dạng Authorization: Bearer <token>.");
  }
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret());
  } catch (err) {
    if (err.name === "TokenExpiredError") fail(401, "TOKEN_EXPIRED", "Phiên đăng nhập đã hết hạn.");
    fail(401, "INVALID_TOKEN", "Token không hợp lệ.");
  }
  if (!isObjectId(payload.sub)) fail(401, "INVALID_TOKEN", "Token không hợp lệ.");
  const user = await User.findById(payload.sub).populate("roles");
  if (!user || user.status !== "active") fail(401, "INVALID_TOKEN", "Token không hợp lệ.");
  req.user = user;
  req.permissions = [...new Set(user.roles.flatMap((r) => r.permissions))].sort();
  next();
}

function requirePermission(code) {
  return (req, res, next) => {
    if (!req.permissions.includes(code)) {
      fail(403, "FORBIDDEN", `Bạn không có quyền thực hiện thao tác này (cần ${code}).`);
    }
    next();
  };
}

module.exports = { authenticate, requirePermission, jwtSecret };
