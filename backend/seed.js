require("dotenv").config();
const bcrypt = require("bcryptjs");
const db = require("./db");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem vai trò và quyền của vai trò"],
  ["roles:create", "Tạo vai trò"],
  ["roles:update", "Sửa vai trò, thay bộ quyền của vai trò"],
  ["roles:delete", "Xóa vai trò"],
  ["roles:assign", "Gán / gỡ vai trò cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
];
const ALL = PERMISSIONS.map(([c]) => c);

const ROLES = [
  { code: "super-admin", name: "Quản trị viên tối cao", description: "Toàn quyền hệ thống", isSystem: true, permissions: ALL },
  {
    code: "user-manager", name: "Quản lý người dùng", description: "Quản lý người dùng và gán vai trò", isSystem: true,
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  { code: "auditor", name: "Kiểm toán viên", description: "Chỉ xem", isSystem: true, permissions: ["users:read", "roles:read", "permissions:read"] },
  { code: "member", name: "Thành viên", description: "Thành viên thông thường", isSystem: true, permissions: [] },
  { code: "tro-giang", name: "Trợ giảng", description: "Vai trò tùy chỉnh: xem người dùng và vai trò", isSystem: false, permissions: ["users:read", "roles:read"] },
];

// [email, fullName, phone, password, role codes]
const USERS = [
  ["20225000@sis.hust.edu.vn", "Nguyễn Văn A", "+84912345678", "Admin@2026", ["super-admin"]],
  ["20225001@sis.hust.edu.vn", "Trần Thị B", "+84912345679", "Manager@2026", ["user-manager"]],
  ["20225002@sis.hust.edu.vn", "Lê Văn C", null, "Auditor@2026", ["auditor"]],
  ["20225003@sis.hust.edu.vn", "Phạm Thị D", null, "Member@2026", ["member"]],
  ["20225004@sis.hust.edu.vn", "Hoàng Văn E", null, "Member@2026", ["member", "tro-giang"]],
  ["20225005@sis.hust.edu.vn", "Đỗ Thị F", null, "Member@2026", ["member"]],
  ["gv.admin@sis.hust.edu.vn", "Giảng viên - Admin", null, "Admin@2026", ["super-admin"]],
  ["gv.manager@sis.hust.edu.vn", "Giảng viên - Manager", null, "Manager@2026", ["user-manager"]],
  ["gv.auditor@sis.hust.edu.vn", "Giảng viên - Auditor", null, "Auditor@2026", ["auditor"]],
  ["gv.member@sis.hust.edu.vn", "Giảng viên - Member", null, "Member@2026", ["member"]],
];

// Wipes Permission / Role / User and recreates them. Assumes an open connection.
async function seed() {
  await Promise.all([Permission.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([Permission.init(), Role.init(), User.init()]);
  await Permission.insertMany(
    PERMISSIONS.map(([code, description]) => {
      const [resource, action] = code.split(":");
      return { code, resource, action, description };
    })
  );
  const roles = await Role.insertMany(ROLES);
  const byCode = Object.fromEntries(roles.map((r) => [r.code, r._id]));
  for (const [email, fullName, phone, password, roleCodes] of USERS) {
    await User.create({
      email, fullName, phone,
      passwordHash: await bcrypt.hash(password, 10),
      roles: roleCodes.map((c) => byCode[c]),
    });
  }
  console.log(`Seeded ${PERMISSIONS.length} permissions, ${ROLES.length} roles, ${USERS.length} users`);
}

async function main() {
  await db.connect();
  await seed();
  await db.disconnect();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { seed };
