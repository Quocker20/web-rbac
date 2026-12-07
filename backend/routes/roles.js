const express = require("express");
const Role = require("../models/Role");
const User = require("../models/User");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const {
  fail, detail, isObjectId, bodyObject, notAllowedFields, parsePaging, parseSort,
  escapeRegex, pageMeta, roleView,
} = require("../utils/http");
const { missingPermissions } = require("../utils/rbac");
const { permissionView } = require("./permissions");

const router = express.Router();
router.use(authenticate);

const CODE_RE = /^[a-z][a-z0-9-]{2,49}$/;

async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) fail(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

async function countUsers(roleId) {
  return User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });
}

// Validates a permission-code list against the catalog; returns the deduplicated list.
async function checkPermissionList(value, field) {
  if (!Array.isArray(value) || value.some((p) => typeof p !== "string")) {
    fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", [detail(field, "INVALID_TYPE", `${field} phải là mảng chuỗi.`)]);
  }
  const codes = [...new Set(value)];
  const known = new Set((await Permission.find({ code: { $in: codes } })).map((p) => p.code));
  const unknown = codes.filter((c) => !known.has(c));
  if (unknown.length) {
    fail(400, "PERMISSION_NOT_FOUND", "Có quyền không tồn tại trong danh mục.",
      unknown.map((c) => detail(field, "NOT_FOUND", `Quyền '${c}' không tồn tại.`)));
  }
  return codes;
}

// R1 - GET /roles
router.get("/", requirePermission("roles:read"), async (req, res) => {
  const { page, limit, skip } = parsePaging(req.query);
  const sortSpec = parseSort(req.query.sort, ["name", "code", "createdAt"], "name");
  const filter = {};
  if (req.query.q !== undefined) {
    if (typeof req.query.q !== "string") fail(400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", [detail("q", "INVALID_TYPE", "q phải là chuỗi.")]);
    const q = req.query.q.trim();
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ name: rx }, { code: rx }];
    }
  }
  const [items, total] = await Promise.all([
    Role.find(filter).sort(sortSpec).skip(skip).limit(limit),
    Role.countDocuments(filter),
  ]);
  const counts = await Promise.all(items.map((r) => countUsers(r._id)));
  res.json({ data: items.map((r, i) => roleView(r, counts[i])), meta: pageMeta(page, limit, total) });
});

// R2 - POST /roles
router.post("/", requirePermission("roles:create"), async (req, res) => {
  const body = bodyObject(req);
  notAllowedFields(body, ["code", "name", "description", "permissions"]);
  const details = [];
  const code = typeof body.code === "string" ? body.code.trim() : body.code;
  const name = typeof body.name === "string" ? body.name.trim() : body.name;
  if (code === undefined) details.push(detail("code", "REQUIRED", "Thiếu code."));
  else if (typeof code !== "string" || !CODE_RE.test(code)) details.push(detail("code", "INVALID_VALUE", "code phải khớp ^[a-z][a-z0-9-]{2,49}$."));
  if (name === undefined) details.push(detail("name", "REQUIRED", "Thiếu name."));
  else if (typeof name !== "string" || name.length < 2 || name.length > 100) details.push(detail("name", "OUT_OF_RANGE", "name phải dài 2-100 ký tự."));
  if (body.description !== undefined && body.description !== null && typeof body.description !== "string") {
    details.push(detail("description", "INVALID_TYPE", "description phải là chuỗi."));
  }
  if (details.length) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);

  const permissions = body.permissions === undefined ? [] : await checkPermissionList(body.permissions, "permissions");
  const missing = missingPermissions(permissions, req.permissions);
  if (missing.length) fail(403, "PRIVILEGE_ESCALATION", `Bạn không thể cấp quyền mà mình không có: ${missing.join(", ")}.`);
  if (await Role.exists({ code })) fail(409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.");

  const role = await Role.create({
    code,
    name,
    description: typeof body.description === "string" ? body.description.trim() || null : null,
    permissions,
  });
  res.status(201).location(`/api/v1/roles/${role._id}`).json(roleView(role, 0));
});

// R3 - GET /roles/:roleId
router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R4 - PATCH /roles/:roleId
router.patch("/:roleId", requirePermission("roles:update"), loadRole, async (req, res) => {
  const body = bodyObject(req);
  notAllowedFields(body, ["name", "description"]);
  const details = [];
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : null;
    if (name === null || name.length < 2 || name.length > 100) details.push(detail("name", "OUT_OF_RANGE", "name phải dài 2-100 ký tự."));
    else req.role.name = name;
  }
  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== "string") details.push(detail("description", "INVALID_TYPE", "description phải là chuỗi."));
    else req.role.description = body.description === null ? null : body.description.trim() || null;
  }
  if (details.length) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R5 - DELETE /roles/:roleId
router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  if (req.role.isSystem) fail(409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
  if ((await countUsers(req.role._id)) > 0) fail(409, "ROLE_IN_USE", "Vai trò đang được gán cho người dùng.");
  await User.updateMany({ roles: req.role._id }, { $pull: { roles: req.role._id } }); // clean soft-deleted users
  await req.role.deleteOne();
  res.status(204).end();
});

// RP1 - GET /roles/:roleId/permissions
router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const items = await Permission.find({ code: { $in: req.role.permissions } }).sort({ resource: 1, code: 1 });
  res.json({ data: items.map(permissionView), meta: { totalItems: items.length } });
});

// RP2 - PUT /roles/:roleId/permissions (replace the whole set)
router.put("/:roleId/permissions", requirePermission("roles:update"), loadRole, async (req, res) => {
  if (req.role.isSystem) fail(409, "SYSTEM_ROLE_PROTECTED", "Không thể thay đổi quyền của vai trò hệ thống.");
  const body = bodyObject(req);
  notAllowedFields(body, ["permissions"]);
  if (body.permissions === undefined) fail(400, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", [detail("permissions", "REQUIRED", "Thiếu permissions.")]);
  const next = await checkPermissionList(body.permissions, "permissions");
  const old = req.role.permissions;
  const changed = [...next.filter((p) => !old.includes(p)), ...old.filter((p) => !next.includes(p))];
  const missing = missingPermissions(changed, req.permissions);
  if (missing.length) fail(403, "PRIVILEGE_ESCALATION", `Bạn không thể thêm/bớt quyền mà mình không có: ${missing.join(", ")}.`);
  req.role.permissions = next;
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

module.exports = router;
