// Starts a freshly seeded backend (in-memory MongoDB in a temp dir), runs the collection with newman, stops it.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const PORT = process.env.TEST_PORT || "3001";
const BASE = `http://localhost:${PORT}/api/v1`;
const resultsDir = path.join(__dirname, "results");
fs.mkdirSync(resultsDir, { recursive: true });

function ping() {
  return new Promise((resolve) => {
    http.get(`${BASE}/me`, (r) => { r.resume(); resolve(true); }).on("error", () => resolve(false));
  });
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rbac-mongo-"));
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, "..", "backend"),
    env: { ...process.env, PORT, MONGODB_URI: "memory", MONGO_DATA_DIR: dataDir, JWT_SECRET: "test-secret" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.stdout.write(`[server] ${d}`));
  server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  let code = 1;
  try {
    for (let i = 0; i < 180 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 1000));
    if (!(await ping())) throw new Error("server did not start");
    const newman = require("newman");
    code = await new Promise((resolve, reject) => {
      newman.run(
        {
          collection: require("./RBAC.postman_collection.json"),
          environment: require("./RBAC.postman_environment.json"),
          envVar: [{ key: "baseUrl", value: BASE }],
          reporters: ["cli", "json", "htmlextra"],
          reporter: {
            json: { export: path.join(resultsDir, "newman-report.json") },
            htmlextra: { export: path.join(resultsDir, "newman-report.html") },
          },
        },
        (err, summary) => (err ? reject(err) : resolve(summary.run.failures.length ? 1 : 0))
      );
    });
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 1000));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(code);
}
main().catch((e) => { console.error(e); process.exit(2); });
