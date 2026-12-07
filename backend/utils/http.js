const mongoose = require("mongoose");

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Throw a uniform API error: { error: { code, message, details? } }
function fail(status, code, message, details) {
  throw new ApiError(status, code, message, details);
}

function detail(field, issue, message) {
  return { field, issue, message };
}

function isObjectId(value) {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// Returns the body (or {}), failing if it is not a JSON object.
function bodyObject(req) {
  const body = req.body === undefined ? {} : req.body;
  if (!isPlainObject(body)) {
    fail(400, "VALIDATION_ERROR", "Nội dung yêu cầu phải là một đối tượng JSON.", [
      detail("body", "INVALID_TYPE", "Body phải là JSON object."),
    ]);
  }
  return body;
}

// Fails with FIELD_NOT_ALLOWED if body has keys outside the allow-list.
function notAllowedFields(body, allowed) {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) {
    fail(
      400,
      "VALIDATION_ERROR",
      "Yêu cầu chứa trường không được phép.",
      extra.map((f) => detail(f, "FIELD_NOT_ALLOWED", `Trường '${f}' không được phép.`))
    );
  }
}

function parsePaging(query) {
  const details = [];
  let page = 1;
  let limit = 10;
  if (query.page !== undefined) {
    if (!/^\d+$/.test(String(query.page)) || Number(query.page) < 1) {
      details.push(detail("page", "OUT_OF_RANGE", "page phải là số nguyên >= 1."));
    } else page = Number(query.page);
  }
  if (query.limit !== undefined) {
    if (!/^\d+$/.test(String(query.limit)) || Number(query.limit) < 1 || Number(query.limit) > 100) {
      details.push(detail("limit", "OUT_OF_RANGE", "limit phải nằm trong khoảng 1-100."));
    } else limit = Number(query.limit);
  }
  if (details.length) fail(400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  return { page, limit, skip: (page - 1) * limit };
}

// sort=-createdAt -> { createdAt: -1, _id: 1 } (only allowed fields)
function parseSort(sort, allowed, fallback) {
  const raw = sort === undefined ? fallback : String(sort);
  const desc = raw.startsWith("-");
  const field = desc ? raw.slice(1) : raw;
  if (!allowed.includes(field)) {
    fail(400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", [
      detail("sort", "FIELD_NOT_SORTABLE", `Chỉ được sắp xếp theo: ${allowed.join(", ")}.`),
    ]);
  }
  return { [field]: desc ? -1 : 1, _id: 1 };
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pageMeta(page, limit, totalItems) {
  return { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) };
}

function roleSummary(role) {
  return { id: String(role._id), code: role.code, name: role.name };
}

// user.roles must be populated; unpopulated ids are skipped.
function userView(user) {
  return {
    id: String(user._id),
    email: user.email,
    fullName: user.fullName,
    phone: user.phone ?? null,
    status: user.status,
    roles: (user.roles || []).filter((r) => r && r.code).map(roleSummary),
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function roleView(role, userCount = 0) {
  return {
    id: String(role._id),
    code: role.code,
    name: role.name,
    description: role.description ?? null,
    isSystem: role.isSystem,
    permissions: role.permissions,
    userCount,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

module.exports = {
  ApiError,
  fail,
  detail,
  isObjectId,
  isPlainObject,
  bodyObject,
  notAllowedFields,
  parsePaging,
  parseSort,
  escapeRegex,
  pageMeta,
  roleSummary,
  userView,
  roleView,
};
