const User = require("../models/User");
const Role = require("../models/Role");

const SUPER_ADMIN_CODE = "super-admin";

// Permissions in `needed` that the caller (`have`) does not hold.
function missingPermissions(needed, have) {
  const owned = new Set(have);
  return needed.filter((p) => !owned.has(p));
}

// True if `user` is currently an active super-admin and no other active super-admin exists.
async function isLastSuperAdmin(user) {
  if (user.status !== "active") return false;
  const role = await Role.findOne({ code: SUPER_ADMIN_CODE });
  if (!role) return false;
  const ids = (user.roles || []).map((r) => String(r._id || r));
  if (!ids.includes(String(role._id))) return false;
  const others = await User.countDocuments({
    _id: { $ne: user._id },
    status: "active",
    roles: role._id,
  });
  return others === 0;
}

module.exports = { missingPermissions, isLastSuperAdmin, SUPER_ADMIN_CODE };
