const mongoose = require("mongoose");

const permissionSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true },
  resource: { type: String, required: true, trim: true },
  action: { type: String, required: true, trim: true },
  description: { type: String, default: "" },
});

module.exports = mongoose.model("Permission", permissionSchema);
