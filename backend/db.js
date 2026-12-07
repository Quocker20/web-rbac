const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

let memoryServer = null;

function mongoUri() {
  return process.env.MONGODB_URI || process.env.MONGO_URI || "";
}

function isMemoryMode() {
  const uri = mongoUri().trim();
  return uri === "" || uri.toLowerCase() === "memory";
}

// Connects to MongoDB (MONGODB_URI / MONGO_URI). When unset or "memory", a
// development-only mongodb-memory-server is started instead (data persisted in .mongo-data).
async function connect() {
  let uri = mongoUri().trim();
  if (isMemoryMode()) {
    const { MongoMemoryServer } = require("mongodb-memory-server");
    const dbPath = process.env.MONGO_DATA_DIR || path.join(__dirname, ".mongo-data");
    fs.mkdirSync(dbPath, { recursive: true });
    memoryServer = await MongoMemoryServer.create({
      instance: {
        dbName: "it4409_rbac",
        dbPath,
        storageEngine: "wiredTiger",
      },
    });
    uri = memoryServer.getUri("it4409_rbac");
    console.log("[db] MONGODB_URI not set -> using mongodb-memory-server (dev only)");
  }
  await mongoose.connect(uri);
  console.log("[db] connected");
}

async function disconnect() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop({ doCleanup: false });
    memoryServer = null;
  }
}

module.exports = { connect, disconnect, isMemoryMode };
