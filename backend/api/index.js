// Vercel serverless entry. Local development still uses server.js.
const crypto = require("crypto");
const mongoose = require("mongoose");
const { app } = require("../server");
const { seed } = require("../seed");
const User = require("../models/User");

let ready = null;

async function init() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI must be set");
  // Without an explicit JWT_SECRET, derive one from the server-only connection string.
  process.env.JWT_SECRET ||= crypto.createHmac("sha256", uri).update("rbac-jwt").digest("hex");
  await mongoose.connect(uri, { dbName: "it4409_rbac", serverSelectionTimeoutMS: 8000 });
  // First run on an empty database: load the demo data.
  if ((await User.countDocuments()) === 0) await seed();
}

module.exports = async (req, res) => {
  try {
    // Reused between warm invocations; retried after a failure.
    ready ||= init().catch((err) => {
      ready = null;
      throw err;
    });
    await ready;
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ nội bộ." } }));
  }
  return app(req, res);
};
