const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Role = require("../models/Role");
const { authenticate, requirePermission } = require("../middleware/auth");
const {
  fail, detail, isObjectId, bodyObject, notAllowedFields, parsePaging, parseSort,
  escapeRegex, pageMeta, userView, roleSummary,
} = require("../utils/http");
const { missingPermissions, isLastSuperAdmin, SUPER_ADMIN_CODE } = require("../utils/rbac");

const router = express.Router();
router.use(authenticate);

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

// Validate (and normalize) user fields; pushes problems to `details`.
function checkFields(body, details, { creating }) {
  const out = {};
  const str = (f, required) => {
    if (body[f] === undefined) {
      if (required) details.push(detail(f, "REQUIRED", `Thiếu ${f}.`));
      return false;
    }
    if (typeof body[f] !== "string") {
      details.push(detail(f, "INVALID_TYPE", `${f} phải là chuỗi.`));
      return false;
    }
    return true;
  };
  if (str("email", creating)) {
    const v = body.email.trim().toLowerCase();
    if (!EMAIL_RE.test(v)) details.push(detail("email", "INVALID_VALUE", "Email không hợp lệ."));
    else out.email = v;
  }
  if (str("fullName", creating)) {
    const v = body.fullName.trim();
    if (v.length < 2 || v.length > 100) details.push(detail("fullName", "OUT_OF_RANGE", "Họ tên phải dài 2-100 ký tự."));
    else out.fullName = v;
  }
  if (body.phone !== undefined) {
    if (body.phone === null || body.phone === "") out.phone = null;
    else if (typeof body.phone !== "string") details.push(detail("phone", "INVALID_TYPE", "phone phải là chuỗi."));
    else if (!PHONE_RE.test(body.phone.trim())) details.push(detail("phone", "INVALID_VALUE", "Số điện thoại phải theo E.164, ví dụ +84912345678."));
    else out.phone = body.phone.trim();
  }
  if (creating && str("password", true)) {
    if (!PASSWORD_RE.test(body.password)) {
      details.push(detail("password", "WEAK_PASSWORD", "Mật khẩu tối thiểu 8 ký tự, gồm chữ hoa, chữ số và ký tự đặc biệt."));
    } else out.password = body.password;
  }
  return out;
}

async function loadUser(req, res, next) {
  const { userId } = req.params;
  const user = isObjectId(userId) ? await User.findById(userId).populate("roles") : null;
  if (!user || user.status === "deleted") fail(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
  req.target = user;
  next();
}

async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) fail(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

// U1 - GET /users
router.get("/", requirePermission("users:read"), async (req, res) => {
  const { q, status, roleId, sort } = req.query;
  const details = [];
  const filter = { status: { $ne: "deleted" } };
  if (q !== undefined) {
    if (typeof q !== "string" || q.trim().length < 2) details.push(detail("q", "OUT_OF_RANGE", "q phải có ít nhất 2 ký tự."));
    else {
      const rx = new RegExp(escapeRegex(q.trim()), "i");
      filter.$or = [{ fullName: rx }, { email: rx }];
    }
  }
  if (status !== undefined) {
    if (!["active", "locked"].includes(status)) details.push(detail("status", "INVALID_VALUE", "status chỉ nhận active hoặc locked."));
    else filter.status = status;
  }
  if (roleId !== undefined) {
    if (!isObjectId(roleId)) details.push(detail("roleId", "INVALID_VALUE", "roleId không hợp lệ."));
    else filter.roles = roleId;
  }
  let paging;
  let sortSpec;
  try {
    paging = parsePaging(req.query);
  } catch (err) {
    details.push(...(err.details || []));
  }
  try {
    sortSpec = parseSort(sort, ["fullName", "email", "createdAt", "lastLoginAt"], "-createdAt");
  } catch (err) {
    details.push(...(err.details || []));
  }
  if (details.length) fail(400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const { page, limit, skip } = paging;
  const [items, total] = await Promise.all([
    User.find(filter).sort(sortSpec).skip(skip).limit(limit).populate("roles"),
    User.countDocuments(filter),
  ]);
  res.json({ data: items.map(userView), meta: pageMeta(page, limit, total) });
});

// U2 - POST /users
router.post("/", requirePermission("users:create"), async (req, res) => {
  const body = bodyObject(req);
  notAllowedFields(body, ["email", "fullName", "phone", "password", "roleIds"]);
  const details = [];
  const clean = checkFields(body, details, { creating: true });
  let roleIds = [];
  if (body.roleIds !== undefined) {
    if (!Array.isArray(body.roleIds) || body.roleIds.some((id) => !isObjectId(id))) {
      details.push(detail("roleIds", "INVALID_TYPE", "roleIds phải là mảng ObjectId."));
    } else roleIds = [...new Set(body.roleIds)];
  }
  if (details.length) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);

  let roles;
  if (roleIds.length) {
    if (!req.permissions.includes("roles:assign")) fail(403, "FORBIDDEN", "Bạn không có quyền gán vai trò (cần roles:assign).");
    roles = await Role.find({ _id: { $in: roleIds } });
    if (roles.length !== roleIds.length) {
      fail(400, "ROLE_NOT_FOUND", "Có vai trò không tồn tại.", [detail("roleIds", "NOT_FOUND", "Có roleId không tồn tại.")]);
    }
    for (const r of roles) {
      const missing = missingPermissions(r.permissions, req.permissions);
      if (missing.length) fail(403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò '${r.code}' vượt quá quyền của bạn.`);
    }
  } else {
    const member = await Role.findOne({ code: "member" });
    roles = member ? [member] : [];
  }

  if (await User.exists({ email: clean.email })) fail(409, "EMAIL_ALREADY_EXISTS", "Email đã tồn tại.");

  const user = await User.create({
    email: clean.email,
    fullName: clean.fullName,
    phone: clean.phone ?? null,
    passwordHash: await bcrypt.hash(clean.password, 10),
    roles: roles.map((r) => r._id),
  });
  await user.populate("roles");
  res.status(201).location(`/api/v1/users/${user._id}`).json(userView(user));
});

// U3 - GET /users/:userId
router.get("/:userId", requirePermission("users:read"), loadUser, async (req, res) => {
  res.json(userView(req.target));
});

// U4 - PATCH /users/:userId
router.patch("/:userId", requirePermission("users:update"), loadUser, async (req, res) => {
  const body = bodyObject(req);
  notAllowedFields(body, ["fullName", "phone", "email", "status"]);
  const details = [];
  const clean = checkFields(body, details, { creating: false });
  if (body.status !== undefined && !["active", "locked"].includes(body.status)) {
    details.push(detail("status", "INVALID_VALUE", "status chỉ nhận active hoặc locked."));
  }
  if (details.length) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);

  const user = req.target;
  if (body.status === "locked" && user.status !== "locked") {
    if (String(user._id) === String(req.user._id)) fail(403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự khóa tài khoản của mình.");
    if (await isLastSuperAdmin(user)) fail(409, "LAST_SUPER_ADMIN", "Không thể khóa super-admin cuối cùng.");
  }
  if (clean.email && clean.email !== user.email && (await User.exists({ email: clean.email, _id: { $ne: user._id } }))) {
    fail(409, "EMAIL_ALREADY_EXISTS", "Email đã tồn tại.");
  }
  for (const f of ["email", "fullName", "phone"]) if (f in clean) user[f] = clean[f];
  if (body.status !== undefined) user.status = body.status;
  await user.save();
  res.json(userView(user));
});

// U5 - DELETE /users/:userId (soft delete)
router.delete("/:userId", requirePermission("users:delete"), loadUser, async (req, res) => {
  const user = req.target;
  if (String(user._id) === String(req.user._id)) fail(403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự xóa tài khoản của mình.");
  if (await isLastSuperAdmin(user)) fail(409, "LAST_SUPER_ADMIN", "Không thể xóa super-admin cuối cùng.");
  user.status = "deleted";
  await user.save();
  res.status(204).end();
});

// UR1 - GET /users/:userId/roles
router.get("/:userId/roles", requirePermission("users:read"), loadUser, async (req, res) => {
  const data = req.target.roles.map(roleSummary);
  res.json({ data, meta: { totalItems: data.length } });
});

// UR2 - PUT /users/:userId/roles/:roleId (idempotent)
router.put("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  const missing = missingPermissions(req.role.permissions, req.permissions);
  if (missing.length) fail(403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò '${req.role.code}' vượt quá quyền của bạn.`);
  await User.updateOne({ _id: req.target._id }, { $addToSet: { roles: req.role._id } });
  res.status(204).end();
});

// UR3 - DELETE /users/:userId/roles/:roleId (idempotent)
router.delete("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  if (String(req.target._id) === String(req.user._id)) fail(403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự gỡ vai trò của mình.");
  const missing = missingPermissions(req.role.permissions, req.permissions);
  if (missing.length) fail(403, "PRIVILEGE_ESCALATION", `Không thể gỡ vai trò '${req.role.code}' vượt quá quyền của bạn.`);
  if (req.role.code === SUPER_ADMIN_CODE && (await isLastSuperAdmin(req.target))) {
    fail(409, "LAST_SUPER_ADMIN", "Không thể gỡ vai trò của super-admin cuối cùng.");
  }
  await User.updateOne({ _id: req.target._id }, { $pull: { roles: req.role._id } });
  res.status(204).end();
});

module.exports = router;
