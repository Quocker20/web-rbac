const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");

const router = express.Router();

const permissionView = (p) => ({
  code: p.code,
  resource: p.resource,
  action: p.action,
  description: p.description,
});

// P1 - GET /permissions
router.get("/", authenticate, requirePermission("permissions:read"), async (req, res) => {
  const filter = {};
  if (typeof req.query.resource === "string" && req.query.resource) filter.resource = req.query.resource;
  const items = await Permission.find(filter).sort({ resource: 1, code: 1 });
  res.json({ data: items.map(permissionView), meta: { totalItems: items.length } });
});

module.exports = router;
module.exports.permissionView = permissionView;
