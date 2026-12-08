// Vercel serverless entry. Local development still uses server.js.
const mongoose = require("mongoose");
const { app } = require("../server");

let connecting = null;

module.exports = async (req, res) => {
  try {
    const uri = process.env.MONGODB_URI;
    if (!uri || !process.env.JWT_SECRET) throw new Error("MONGODB_URI and JWT_SECRET must be set");
    // Reuse the connection between warm invocations; retry after a failure.
    if (!connecting || mongoose.connection.readyState === 0) {
      connecting = mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 }).catch((err) => {
        connecting = null;
        throw err;
      });
    }
    await connecting;
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ nội bộ." } }));
  }
  return app(req, res);
};
