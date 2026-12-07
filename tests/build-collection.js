// Generates RBAC.postman_collection.json + RBAC.postman_environment.json
// Usage: node build-collection.js
const fs = require("fs");
const path = require("path");

const items = [];
let folder = null;

function startFolder(name) {
  folder = { name, item: [] };
  items.push(folder);
}

// opts: { name, method, path, token (variable name | null), body (object | string), headers, tests (string[] of JS), pre }
function req(o) {
  const header = [];
  if (o.token) header.push({ key: "Authorization", value: `Bearer {{${o.token}}}` });
  if (o.body !== undefined) header.push({ key: "Content-Type", value: "application/json" });
  for (const [k, v] of Object.entries(o.headers || {})) header.push({ key: k, value: v });
  const item = {
    name: o.name,
    request: {
      method: o.method,
      header,
      url: { raw: `{{baseUrl}}${o.path}`, host: ["{{baseUrl}}"], path: o.path.split("?")[0].split("/").filter(Boolean), query: [] },
    },
    event: [],
  };
  const q = o.path.split("?")[1];
  if (q) item.request.url.query = q.split("&").map((p) => ({ key: p.split("=")[0], value: p.split("=")[1] }));
  if (o.body !== undefined) {
    item.request.body = {
      mode: "raw",
      raw: typeof o.body === "string" ? o.body : JSON.stringify(o.body, null, 2),
      options: { raw: { language: "json" } },
    };
  }
  if (o.pre) item.event.push({ listen: "prerequest", script: { type: "text/javascript", exec: o.pre.split("\n") } });
  item.event.push({ listen: "test", script: { type: "text/javascript", exec: o.tests.join("\n").split("\n") } });
  folder.item.push(item);
}

// ---- reusable assertion snippets ----
const status = (code) => `pm.test("status is ${code}", () => pm.response.to.have.status(${code}));`;
const errCode = (code) =>
  `pm.test("error.code is ${code}", () => { const j = pm.response.json(); pm.expect(j).to.have.property("error"); pm.expect(j.error.code).to.eql("${code}"); });`;
const jsonCT = `pm.test("error body is JSON { error: { code, message } }", () => { const j = pm.response.json(); pm.expect(j.error).to.have.property("code"); pm.expect(j.error).to.have.property("message"); });`;
const noHash = `pm.test("response contains no passwordHash", () => pm.expect(pm.response.text()).to.not.include("passwordHash"));`;
const issue = (field, iss) =>
  `pm.test("details has ${field}: ${iss}", () => { const d = pm.response.json().error.details || []; pm.expect(d.some(x => x.field === "${field}" && x.issue === "${iss}")).to.be.true; });`;
const fail = (code, ...extra) => [status(code[0]), errCode(code[1]), jsonCT, ...extra];

const login = (name, email, pw, tokenVar, extraTests = []) =>
  req({
    name,
    method: "POST",
    path: "/auth/tokens",
    body: { grantType: "password", email, password: pw },
    tests: [
      status(200),
      `pm.test("Cache-Control: no-store", () => pm.expect(pm.response.headers.get("Cache-Control")).to.include("no-store"));`,
      `pm.test("tokenType Bearer + accessToken", () => { const j = pm.response.json(); pm.expect(j.tokenType).to.eql("Bearer"); pm.expect(j.accessToken).to.be.a("string"); pm.expect(j.expiresIn).to.be.a("number"); });`,
      `pm.collectionVariables.set("${tokenVar}", pm.response.json().accessToken);`,
      ...extraTests,
    ],
  });

// ============ 0. Setup ============
startFolder("00 Setup (tokens, role ids, fixtures)");
login("S01 login super-admin", "20225000@sis.hust.edu.vn", "Admin@2026", "tokenAdmin");
login("S02 login user-manager", "20225001@sis.hust.edu.vn", "Manager@2026", "tokenManager");
login("S03 login auditor", "20225002@sis.hust.edu.vn", "Auditor@2026", "tokenAuditor");
login("S04 login member", "20225003@sis.hust.edu.vn", "Member@2026", "tokenMember");
req({
  name: "S05 GET /roles (capture role ids)",
  method: "GET",
  path: "/roles?limit=100",
  token: "tokenAdmin",
  tests: [
    status(200),
    `const roles = pm.response.json().data;
const id = (c) => { const r = roles.find(x => x.code === c); pm.expect(r, "role " + c).to.exist; return r.id; };
pm.test("seeded roles exist", () => {
  pm.collectionVariables.set("roleSuperAdmin", id("super-admin"));
  pm.collectionVariables.set("roleUserManager", id("user-manager"));
  pm.collectionVariables.set("roleAuditor", id("auditor"));
  pm.collectionVariables.set("roleMember", id("member"));
  pm.collectionVariables.set("roleTroGiang", id("tro-giang"));
});`,
  ],
});
req({
  name: "S06 GET /me as user-manager (capture own id)",
  method: "GET",
  path: "/me",
  token: "tokenManager",
  tests: [status(200), `pm.collectionVariables.set("managerId", pm.response.json().id);`],
});
req({
  name: "S07 create fixture user 'Nguyen Van Setup' (super-admin)",
  method: "POST",
  path: "/users",
  token: "tokenAdmin",
  pre: `pm.collectionVariables.set("runId", String(Date.now()));`,
  body: { email: "setup.{{runId}}@example.com", fullName: "Nguyen Van Setup", password: "Setup@2026" },
  tests: [status(201)],
});

// ============ T01 - T05 ============
startFolder("T01-T05 Authentication & list");
req({ name: "T01 GET /users without token -> 401 UNAUTHENTICATED", method: "GET", path: "/users", tests: fail([401, "UNAUTHENTICATED"]) });
req({ name: "T02 GET /users as member -> 403 FORBIDDEN", method: "GET", path: "/users", token: "tokenMember", tests: fail([403, "FORBIDDEN"]) });
req({
  name: "T03 GET /users?page=2&limit=3&sort=fullName as auditor -> 200 + meta",
  method: "GET",
  path: "/users?page=2&limit=3&sort=fullName",
  token: "tokenAuditor",
  tests: [
    status(200),
    `pm.test("meta correct", () => {
  const j = pm.response.json(); const m = j.meta;
  pm.expect(m.page).to.eql(2); pm.expect(m.limit).to.eql(3);
  pm.expect(m.totalItems).to.be.a("number").and.above(3);
  pm.expect(m.totalPages).to.eql(Math.ceil(m.totalItems / 3));
  pm.expect(j.data.length).to.eql(Math.min(3, Math.max(0, m.totalItems - 3)));
});`,
    `pm.test("items have id (no _id/__v) and no passwordHash", () => { const t = pm.response.text(); pm.expect(t).to.not.include("passwordHash"); pm.expect(t).to.not.include("_id"); pm.response.json().data.forEach(u => pm.expect(u).to.have.property("id")); });`,
  ],
});
req({
  name: "T04 GET /users?q=nguyen&status=active as auditor -> only matches",
  method: "GET",
  path: "/users?q=nguyen&status=active",
  token: "tokenAuditor",
  tests: [
    status(200),
    `pm.test("at least one match, all match q and status", () => {
  const d = pm.response.json().data;
  pm.expect(d.length).to.be.above(0);
  d.forEach(u => {
    pm.expect((u.fullName + " " + u.email).toLowerCase()).to.include("nguyen");
    pm.expect(u.status).to.eql("active");
  });
});`,
  ],
});
req({
  name: "T05 GET /users?limit=500 as auditor -> 400 INVALID_QUERY_PARAMETER",
  method: "GET",
  path: "/users?limit=500",
  token: "tokenAuditor",
  tests: fail([400, "INVALID_QUERY_PARAMETER"], `pm.test("details present", () => pm.expect(pm.response.json().error.details).to.be.an("array").that.is.not.empty);`),
});

// ============ T06 - T14 ============
startFolder("T06-T14 User creation / update / roles");
req({
  name: "T06 POST /users valid as user-manager -> 201 + Location",
  method: "POST",
  path: "/users",
  token: "tokenManager",
  body: { email: "t06.{{runId}}@example.com", fullName: "Test Sau", phone: "+84911000111", password: "Valid@2026" },
  tests: [
    status(201),
    `pm.test("Location header points to new user", () => { const j = pm.response.json(); pm.expect(pm.response.headers.get("Location")).to.eql("/api/v1/users/" + j.id); });`,
    noHash,
    `pm.test("default role is member", () => { const j = pm.response.json(); pm.expect(j.roles.map(r => r.code)).to.eql(["member"]); pm.expect(j.status).to.eql("active"); });`,
    `pm.collectionVariables.set("userId", pm.response.json().id);`,
    `pm.collectionVariables.set("userSnapshot", JSON.stringify(pm.response.json()));`,
  ],
});
req({
  name: "T07 POST /users duplicate email as user-manager -> 409 EMAIL_ALREADY_EXISTS",
  method: "POST",
  path: "/users",
  token: "tokenManager",
  body: { email: "t06.{{runId}}@example.com", fullName: "Dup User", password: "Valid@2026" },
  tests: fail([409, "EMAIL_ALREADY_EXISTS"]),
});
req({
  name: "T08 POST /users password '123' as user-manager -> 400 WEAK_PASSWORD",
  method: "POST",
  path: "/users",
  token: "tokenManager",
  body: { email: "t08.{{runId}}@example.com", fullName: "Weak Pw", password: "123" },
  tests: fail([400, "VALIDATION_ERROR"], issue("password", "WEAK_PASSWORD")),
});
req({
  name: "T09 POST /users roleIds:[super-admin] as user-manager -> 403 PRIVILEGE_ESCALATION",
  method: "POST",
  path: "/users",
  token: "tokenManager",
  body: { email: "t09.{{runId}}@example.com", fullName: "Escalate", password: "Valid@2026", roleIds: ["{{roleSuperAdmin}}"] },
  tests: fail([403, "PRIVILEGE_ESCALATION"]),
});
req({
  name: "T10 PATCH /users/:id {phone} as user-manager -> 200, others unchanged",
  method: "PATCH",
  path: "/users/{{userId}}",
  token: "tokenManager",
  body: { phone: "+84911222333" },
  tests: [
    status(200),
    `pm.test("phone updated, other fields unchanged", () => {
  const before = JSON.parse(pm.collectionVariables.get("userSnapshot")); const after = pm.response.json();
  pm.expect(after.phone).to.eql("+84911222333");
  ["id", "email", "fullName", "status", "createdAt"].forEach(k => pm.expect(after[k]).to.eql(before[k]));
  pm.expect(after.roles).to.eql(before.roles);
});`,
    noHash,
  ],
});
req({
  name: "T11 PATCH /users/:id {roles} as user-manager -> 400 FIELD_NOT_ALLOWED",
  method: "PATCH",
  path: "/users/{{userId}}",
  token: "tokenManager",
  body: { roles: ["{{roleSuperAdmin}}"] },
  tests: fail([400, "VALIDATION_ERROR"], issue("roles", "FIELD_NOT_ALLOWED")),
});
req({
  name: "T12 PATCH /users/<self> {status:locked} as user-manager -> 403 SELF_ACTION_FORBIDDEN",
  method: "PATCH",
  path: "/users/{{managerId}}",
  token: "tokenManager",
  body: { status: "locked" },
  tests: fail([403, "SELF_ACTION_FORBIDDEN"]),
});
req({ name: "T13a PUT /users/:id/roles/<auditor> (1st) -> 204", method: "PUT", path: "/users/{{userId}}/roles/{{roleAuditor}}", token: "tokenManager", tests: [status(204), `pm.test("empty body", () => pm.expect(pm.response.text()).to.eql(""));`] });
req({ name: "T13b PUT /users/:id/roles/<auditor> (2nd) -> 204", method: "PUT", path: "/users/{{userId}}/roles/{{roleAuditor}}", token: "tokenManager", tests: [status(204), `pm.test("empty body", () => pm.expect(pm.response.text()).to.eql(""));`] });
req({
  name: "T13c GET /users/:id/roles -> auditor appears exactly once",
  method: "GET",
  path: "/users/{{userId}}/roles",
  token: "tokenManager",
  tests: [
    status(200),
    `pm.test("no duplicate auditor", () => { const d = pm.response.json().data; pm.expect(d.filter(r => r.code === "auditor").length).to.eql(1); pm.expect(d.length).to.eql(2); pm.expect(pm.response.json().meta.totalItems).to.eql(2); });`,
  ],
});
req({ name: "T14 PUT /users/:id/roles/<super-admin> as user-manager -> 403 PRIVILEGE_ESCALATION", method: "PUT", path: "/users/{{userId}}/roles/{{roleSuperAdmin}}", token: "tokenManager", tests: fail([403, "PRIVILEGE_ESCALATION"]) });

// ============ T15 - T18 ============
startFolder("T15-T18 Revocation, delete, ids");
req({
  name: "T15a create user A with role user-manager (super-admin)",
  method: "POST",
  path: "/users",
  token: "tokenAdmin",
  body: { email: "t15.{{runId}}@example.com", fullName: "User A Manager", password: "Valid@2026", roleIds: ["{{roleUserManager}}"] },
  tests: [status(201), `pm.collectionVariables.set("userAId", pm.response.json().id);`],
});
login("T15b login as A (old token)", "t15.{{runId}}@example.com", "Valid@2026", "tokenA");
req({ name: "T15c GET /users with A's token (precondition) -> 200", method: "GET", path: "/users", token: "tokenA", tests: [status(200)] });
req({ name: "T15d super-admin removes user-manager role of A -> 204", method: "DELETE", path: "/users/{{userAId}}/roles/{{roleUserManager}}", token: "tokenAdmin", tests: [status(204)] });
req({ name: "T15 GET /users with A's OLD token -> 403 immediately", method: "GET", path: "/users", token: "tokenA", tests: fail([403, "FORBIDDEN"]) });
req({ name: "T16 DELETE /users/:id as user-manager -> 403 FORBIDDEN", method: "DELETE", path: "/users/{{userId}}", token: "tokenManager", tests: fail([403, "FORBIDDEN"]) });
req({ name: "T17a DELETE /users/:id as super-admin -> 204", method: "DELETE", path: "/users/{{userId}}", token: "tokenAdmin", tests: [status(204), `pm.test("empty body", () => pm.expect(pm.response.text()).to.eql(""));`] });
req({ name: "T17b GET /users/:id after delete -> 404 USER_NOT_FOUND", method: "GET", path: "/users/{{userId}}", token: "tokenAdmin", tests: fail([404, "USER_NOT_FOUND"]) });
req({
  name: "T17c login as deleted user -> 401",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "password", email: "t06.{{runId}}@example.com", password: "Valid@2026" },
  tests: fail([401, "INVALID_CREDENTIALS"]),
});
req({ name: "T18 GET /users/abc as super-admin -> 404 USER_NOT_FOUND (not 500)", method: "GET", path: "/users/abc", token: "tokenAdmin", tests: fail([404, "USER_NOT_FOUND"]) });

// ============ T19 - T24 ============
startFolder("T19-T24 Roles & misc");
req({
  name: "T19 POST /roles duplicate code as super-admin -> 409 ROLE_CODE_EXISTS",
  method: "POST",
  path: "/roles",
  token: "tokenAdmin",
  body: { code: "tro-giang", name: "Trợ giảng 2", permissions: ["users:read"] },
  tests: fail([409, "ROLE_CODE_EXISTS"]),
});
req({
  name: "T20 PUT /roles/<member>/permissions as super-admin -> 409 SYSTEM_ROLE_PROTECTED",
  method: "PUT",
  path: "/roles/{{roleMember}}/permissions",
  token: "tokenAdmin",
  body: { permissions: ["users:read"] },
  tests: fail([409, "SYSTEM_ROLE_PROTECTED"]),
});
req({ name: "T21 DELETE /roles/<tro-giang, in use> as super-admin -> 409 ROLE_IN_USE", method: "DELETE", path: "/roles/{{roleTroGiang}}", token: "tokenAdmin", tests: fail([409, "ROLE_IN_USE"]) });
req({
  name: "T22 PUT /roles/<tro-giang>/permissions 'users:fly' as super-admin -> 400 PERMISSION_NOT_FOUND",
  method: "PUT",
  path: "/roles/{{roleTroGiang}}/permissions",
  token: "tokenAdmin",
  body: { permissions: ["users:read", "users:fly"] },
  tests: fail([400, "PERMISSION_NOT_FOUND"]),
});
req({
  name: "T23 GET /users as member with X-User-Role: admin -> still 403",
  method: "GET",
  path: "/users",
  token: "tokenMember",
  headers: { "X-User-Role": "admin", "X-Permissions": "users:read" },
  tests: fail([403, "FORBIDDEN"]),
});
req({
  name: "T24 POST /users malformed JSON as user-manager -> 400 MALFORMED_JSON",
  method: "POST",
  path: "/users",
  token: "tokenManager",
  body: '{ "email": "x@example.com", "fullName": ',
  tests: fail([400, "MALFORMED_JSON"]),
});

// ============ Step-1 checks (II.8.2) ============
startFolder("Extra Step-1 auth checks (8.2)");
req({
  name: "E1 login wrong password -> 401 INVALID_CREDENTIALS",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "password", email: "20225000@sis.hust.edu.vn", password: "Wrong@2026" },
  tests: [...fail([401, "INVALID_CREDENTIALS"]), `pm.collectionVariables.set("badLoginMsg", pm.response.json().error.message);`],
});
req({
  name: "E2 login unknown email -> 401, same message",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "password", email: "nobody@sis.hust.edu.vn", password: "Admin@2026" },
  tests: [...fail([401, "INVALID_CREDENTIALS"]), `pm.test("same message as wrong password", () => pm.expect(pm.response.json().error.message).to.eql(pm.collectionVariables.get("badLoginMsg")));`],
});
req({
  name: "E3 login missing password -> 400 VALIDATION_ERROR REQUIRED",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "password", email: "20225000@sis.hust.edu.vn" },
  tests: fail([400, "VALIDATION_ERROR"], issue("password", "REQUIRED")),
});
req({
  name: "E4 login grantType != password -> 400 UNSUPPORTED",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "refresh", email: "20225000@sis.hust.edu.vn", password: "Admin@2026" },
  tests: fail([400, "VALIDATION_ERROR"], issue("grantType", "UNSUPPORTED")),
});
req({ name: "E5 GET /me without header -> 401 UNAUTHENTICATED", method: "GET", path: "/me", tests: fail([401, "UNAUTHENTICATED"]) });
req({
  name: "E6 GET /me with token tampered by 1 char -> 401 INVALID_TOKEN",
  method: "GET",
  path: "/me",
  headers: { Authorization: "Bearer {{tokenAdminTampered}}" },
  pre: `const t = pm.collectionVariables.get("tokenAdmin"); const last = t.slice(-1); pm.collectionVariables.set("tokenAdminTampered", t.slice(0, -1) + (last === "A" ? "B" : "A"));`,
  tests: fail([401, "INVALID_TOKEN"]),
});
req({
  name: "E7 GET /me valid -> 200 with permissions, no passwordHash",
  method: "GET",
  path: "/me",
  token: "tokenAdmin",
  tests: [
    status(200),
    noHash,
    `pm.test("permissions sorted array incl. all 10 for super-admin", () => { const p = pm.response.json().permissions; pm.expect(p).to.be.an("array").with.lengthOf(10); pm.expect(p).to.eql([...p].sort()); });`,
  ],
});
req({
  name: "E8 locked account login -> 403 ACCOUNT_LOCKED",
  method: "POST",
  path: "/auth/tokens",
  body: { grantType: "password", email: "20225005@sis.hust.edu.vn", password: "Member@2026" },
  pre: "// precondition: lock 20225005 is done in E8a",
  tests: fail([403, "ACCOUNT_LOCKED"]),
});
// precondition for E8: lock the account first (insert E8a before E8)
{
  const f = items[items.length - 1];
  const e8 = f.item.pop();
  req({
    name: "E8a find + lock user 20225005 (user-manager)",
    method: "GET",
    path: "/users?q=20225005",
    token: "tokenManager",
    tests: [status(200), `pm.collectionVariables.set("lockTargetId", pm.response.json().data[0].id);`],
  });
  req({ name: "E8b PATCH lock 20225005 -> 200 locked", method: "PATCH", path: "/users/{{lockTargetId}}", token: "tokenManager", body: { status: "locked" }, tests: [status(200), `pm.test("locked", () => pm.expect(pm.response.json().status).to.eql("locked"));`] });
  f.item.push(e8);
}
req({ name: "E9 unknown endpoint -> 404 ENDPOINT_NOT_FOUND", method: "GET", path: "/nope", token: "tokenAdmin", tests: fail([404, "ENDPOINT_NOT_FOUND"]) });
req({ name: "E10 GET /permissions as super-admin -> 200 (10 entries)", method: "GET", path: "/permissions", token: "tokenAdmin", tests: [status(200), `pm.test("10 permissions", () => pm.expect(pm.response.json().data.length).to.eql(10));`] });

const collection = {
  info: {
    name: "RBAC IT4409 - T01-T24",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    description: "Run against a freshly seeded server. Seed accounts per README.md. Uses {{baseUrl}}.",
  },
  item: items,
  variable: [{ key: "baseUrl", value: "http://localhost:3001/api/v1" }],
};
const environment = {
  id: "rbac-local-env",
  name: "RBAC local",
  values: [{ key: "baseUrl", value: "http://localhost:3001/api/v1", enabled: true }],
  _postman_variable_scope: "environment",
};

fs.writeFileSync(path.join(__dirname, "RBAC.postman_collection.json"), JSON.stringify(collection, null, 2));
fs.writeFileSync(path.join(__dirname, "RBAC.postman_environment.json"), JSON.stringify(environment, null, 2));
console.log("written collection with", items.reduce((n, f) => n + f.item.length, 0), "requests");
