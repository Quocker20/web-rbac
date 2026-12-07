// Frontend check: fresh backend (:3001) + static server for frontend/ (127.0.0.1:5500) + Playwright (chromium).
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright");

const SHOTS = path.join(__dirname, "results", "screenshots");
const FRONT = path.join(__dirname, "..", "frontend");
fs.mkdirSync(SHOTS, { recursive: true });
const checks = [];
const check = (name, ok, extra = "") => {
  checks.push({ name, ok: !!ok, extra });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};

function startStatic() {
  const server = http.createServer((req, res) => {
    const f = path.join(FRONT, req.url === "/" ? "index.html" : req.url.split("?")[0]);
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": f.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream" });
      res.end(buf);
    });
  });
  return new Promise((r) => server.listen(5500, "127.0.0.1", () => r(server)));
}

function ping() {
  return new Promise((resolve) => http.get("http://localhost:3001/api/v1/me", (r) => { r.resume(); resolve(true); }).on("error", () => resolve(false)));
}

const URL = "http://127.0.0.1:5500/";
async function login(browser, email, pw, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(URL);
  await page.locator(".login input[type=text]").fill(email);
  await page.locator(".login input[type=password]").fill(pw);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.locator(".header").waitFor();
  return { ctx, page };
}
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(SHOTS, name + ".png"), ...opts });
const count = (page, role, name) => page.getByRole(role, { name, exact: true }).count();
const tabNames = async (page) => (await page.locator(".tabs button").allInnerTexts()).map((s) => s.trim());

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rbac-mongo-ui-"));
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, "..", "backend"),
    env: { ...process.env, PORT: "3001", MONGODB_URI: "memory", MONGO_DATA_DIR: dataDir, JWT_SECRET: "test-secret" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  const staticServer = await startStatic();
  let browser;
  try {
    for (let i = 0; i < 180 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 1000));
    browser = await chromium.launch();

    // ---- S03: wrong password ----
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const msgs = [];
      page.on("console", (m) => msgs.push(m.text()));
      await page.goto(URL);
      await shot(page, "S02_login_screen");
      await page.locator(".login input[type=text]").fill("20225000@sis.hust.edu.vn");
      await page.locator(".login input[type=password]").fill("Sai@2026");
      await page.getByRole("button", { name: "Đăng nhập" }).click();
      await page.locator(".login .err").waitFor();
      const errTxt = await page.locator(".login .err").innerText();
      check("S03 wrong password shows server message", errTxt.includes("Email hoặc mật khẩu không đúng"), errTxt);
      await shot(page, "S03_login_wrong_password");
      check("no CDN/console errors on login page", !msgs.some((m) => /net::ERR|Failed to load resource: net/.test(m)), msgs.filter((m) => /net::ERR/.test(m)).join(" | "));
      await ctx.close();
    }

    // ---- S04: super-admin ----
    {
      const { ctx, page } = await login(browser, "20225000@sis.hust.edu.vn", "Admin@2026");
      const tabs = await tabNames(page);
      check("super-admin tabs", tabs.join("|") === "Người dùng|Vai trò|Hồ sơ của tôi", tabs.join("|"));
      const header = await page.locator(".header").innerText();
      check("S04 header shows name, email, role, title", header.includes("Quản lý Người dùng & Phân quyền") && header.includes("Nguyễn Văn A") && header.includes("20225000@sis.hust.edu.vn"), header.replace(/\n/g, " "));
      await shot(page, "S04_login_success_super_admin");
      check("super-admin: + Thêm người dùng", (await count(page, "button", "+ Thêm người dùng")) === 1);
      check("super-admin: has Xóa buttons", (await count(page, "button", "Xóa")) > 0);
      check("super-admin: has Vai trò buttons", (await page.locator("tbody").getByRole("button", { name: "Vai trò", exact: true }).count()) > 0);
      await page.locator(".pagination select").selectOption("20");
      await page.waitForTimeout(500);
      // own row
      const selfRow = page.locator("tr", { hasText: "(bạn)" });
      check("own row marked (bạn)", (await selfRow.count()) === 1);
      check("own row: Khóa disabled", await selfRow.getByRole("button", { name: "Khóa", exact: true }).isDisabled());
      check("own row: Xóa disabled", await selfRow.getByRole("button", { name: "Xóa", exact: true }).isDisabled());
      // Authorization header on requests
      const reqs = [];
      page.on("request", (r) => { if (r.url().includes("/api/v1/") ) reqs.push(r); });
      await page.locator("tbody").getByRole("button", { name: "Vai trò", exact: true }).first().click(); // opens modal
      await page.getByRole("heading", { name: /Vai trò của/ }).waitFor();
      await page.getByRole("button", { name: "Hủy" }).click();
      await page.locator("select").nth(1).selectOption({ index: 1 }); // role filter -> list reload
      await page.waitForTimeout(500);
      const authed = reqs.filter((r) => r.method() !== "OPTIONS");
      check("every API request has Authorization: Bearer", authed.length > 0 && authed.every((r) => /^Bearer /.test(r.headers()["authorization"] || "")), `${authed.length} requests`);
      await page.locator("select").nth(1).selectOption({ index: 0 });

      // pagination / S07
      await page.locator(".pagination select").selectOption("5");
      await page.waitForTimeout(500);
      const pag = await page.locator(".pagination").innerText();
      check("pagination footer (5/page, page 1/2, Prev disabled)", /Trang 1\/2/.test(pag.replace(/\s+/g, " ")) && (await page.getByRole("button", { name: "Prev" }).isDisabled()), pag.replace(/\s+/g, " "));
      await shot(page, "S07_user_list_pagination");
      await page.getByRole("button", { name: "Next" }).click();
      await page.waitForTimeout(500);
      const firstStt = await page.locator("tbody tr td:first-child").first().innerText();
      check("STT continuous across pages (page 2 starts at 6)", firstStt.trim() === "6", firstStt);
      check("Next disabled on last page", await page.getByRole("button", { name: "Next" }).isDisabled());
      await page.getByRole("button", { name: "Prev" }).click();
      // search resets page + debounce
      await page.getByPlaceholder(/Tìm theo tên/).fill("gv.");
      await page.waitForTimeout(900);
      const rows = await page.locator("tbody tr").count();
      check("search 'gv.' returns 4 lecturer rows", rows === 4, String(rows));
      await shot(page, "S07b_user_search_filtered");
      await page.getByPlaceholder(/Tìm theo tên/).fill("");
      await page.waitForTimeout(700);

      // S08: add-user modal validation + duplicate
      await page.getByRole("button", { name: "+ Thêm người dùng" }).click();
      await page.getByRole("button", { name: "Lưu" }).click();
      const errs = await page.locator(".modal .err").allInnerTexts();
      check("add-user modal: 3 FE validation errors (email, fullName, password)", errs.length === 3, errs.join(" | "));
      const modalInputs = page.locator(".modal input[type=text]");
      await modalInputs.nth(0).fill("20225001@sis.hust.edu.vn");
      await modalInputs.nth(1).fill("Trùng Email");
      await page.locator(".modal input[type=password]").fill("Valid@2026");
      await page.getByRole("button", { name: "Lưu" }).click();
      await page.waitForFunction(() => /đã tồn tại/i.test(document.querySelector(".modal").innerText));
      const dup = await page.locator(".modal .err").allInnerTexts();
      check("S08 duplicate email error shown under Email", dup.length === 1 && /tồn tại/.test(dup[0]), dup.join("|"));
      await shot(page, "S08_add_user_modal_duplicate_email");
      await page.getByRole("button", { name: "Hủy" }).click();

      // roles tab
      await page.locator(".tabs").getByRole("button", { name: "Vai trò", exact: true }).click();
      await page.locator("tbody tr").first().waitFor();
      await page.waitForTimeout(500);
      check("roles tab: + Thêm vai trò", (await count(page, "button", "+ Thêm vai trò")) === 1);
      const sysRows = page.locator("tr", { hasText: "Hệ thống" });
      const sysDeleteCount = await sysRows.getByRole("button", { name: "Xóa", exact: true }).count();
      check("system roles have no Xóa button", sysDeleteCount === 0);
      const tg = page.locator("tr", { hasText: "tro-giang" });
      check("custom role has Sửa + Xóa", (await tg.getByRole("button", { name: "Sửa" }).count()) === 1 && (await tg.getByRole("button", { name: "Xóa" }).count()) === 1);
      await shot(page, "S10_roles_page");
      // S11: delete in-use role -> 409 toast
      await tg.getByRole("button", { name: "Xóa" }).click();
      await page.locator(".toast.error").waitFor();
      const toast = await page.locator(".toast").innerText();
      check("S11 deleting in-use role shows 409 message toast", /đang được gán/.test(toast), toast);
      await shot(page, "S11_delete_role_in_use_409");
      // S10 edit modal
      await tg.getByRole("button", { name: "Sửa" }).click();
      await page.locator(".perm-group").first().waitFor();
      check("role edit modal groups permissions by resource (3 groups)", (await page.locator(".perm-group").count()) === 3);
      await shot(page, "S10b_role_edit_modal_permissions");
      await page.getByRole("button", { name: "Hủy" }).click();
      // system role modal: all disabled
      await page.locator("tr", { hasText: "auditor" }).getByRole("button", { name: "Sửa" }).click();
      await page.locator(".perm-group").first().waitFor();
      const enabled = await page.locator(".perm-group input:not([disabled])").count();
      check("system role modal: all permission checkboxes disabled", enabled === 0, String(enabled));
      await page.getByRole("button", { name: "Hủy" }).click();
      // create role flow (admin)
      await page.getByRole("button", { name: "+ Thêm vai trò" }).click();
      await page.locator(".modal input[type=text]").nth(0).fill("ui-test-role");
      await page.locator(".modal input[type=text]").nth(1).fill("UI Test Role");
      await page.locator(".perm-group label", { hasText: "users:read" }).locator("input").check();
      await page.getByRole("button", { name: "Lưu" }).click();
      await page.locator(".toast.success").waitFor();
      await page.locator("tr", { hasText: "ui-test-role" }).waitFor({ timeout: 5000 }).catch(() => {});
      check("create role via UI -> row appears", (await page.locator("tr", { hasText: "ui-test-role" }).count()) === 1);
      // delete it (unused) -> success
      await page.locator("tr", { hasText: "ui-test-role" }).getByRole("button", { name: "Xóa" }).click();
      await page.waitForFunction(() => !document.body.innerText.includes("ui-test-role"));
      check("delete unused custom role via UI (confirm dialog)", true);

      // profile tab
      await page.locator(".tabs").getByRole("button", { name: "Hồ sơ của tôi" }).click();
      const prof = await page.locator(".card").innerText();
      check("profile shows 10 effective permissions", (await page.locator(".card .badge").count()) >= 10, "");
      await shot(page, "S04b_profile_super_admin");

      // token removal -> back to login
      await page.locator(".tabs").getByRole("button", { name: "Người dùng", exact: true }).click();
      await page.evaluate(() => sessionStorage.removeItem("rbac_token"));
      await page.locator(".toolbar select").first().selectOption("locked"); // triggers an API call with no token
      await page.locator(".login").waitFor({ timeout: 8000 });
      const expired = await page.locator(".toast.error").innerText().catch(() => "");
      check("deleting token then acting -> back to login with expiry message", /hết hạn/.test(expired), expired);
      await shot(page, "S04c_session_expired_back_to_login");
      await ctx.close();
    }

    // ---- S05: user-manager ----
    {
      const { ctx, page } = await login(browser, "20225001@sis.hust.edu.vn", "Manager@2026");
      await page.waitForSelector("tbody tr");
      await page.locator(".pagination select").selectOption("20");
      await page.waitForTimeout(500);
      check("user-manager tabs", (await tabNames(page)).join("|") === "Người dùng|Vai trò|Hồ sơ của tôi");
      check("user-manager: no Xóa button", (await count(page, "button", "Xóa")) === 0);
      check("user-manager: has Vai trò (assign) buttons", (await page.locator("tbody").getByRole("button", { name: "Vai trò", exact: true }).count()) > 0);
      check("user-manager: + Thêm người dùng", (await count(page, "button", "+ Thêm người dùng")) === 1);
      const selfRow = page.locator("tr", { hasText: "(bạn)" });
      check("S05 own row Khóa disabled", await selfRow.getByRole("button", { name: "Khóa", exact: true }).isDisabled());
      await shot(page, "S05_user_manager_users_page");
      // S09 assign modal: super-admin role over-privilege disabled
      await page.locator("tr", { hasText: "Đỗ Thị F" }).getByRole("button", { name: "Vai trò", exact: true }).click();
      await page.getByRole("heading", { name: /Vai trò của Đỗ Thị F/ }).waitFor();
      await page.waitForSelector(".modal .check");
      const superLbl = page.locator(".modal .check", { hasText: "super-admin" });
      check("S09 super-admin role disabled w/ note", (await superLbl.locator("input").isDisabled()) && /vượt quyền/.test(await superLbl.innerText()), await superLbl.innerText());
      const audLbl = page.locator(".modal .check", { hasText: "auditor" });
      await audLbl.locator("input").check();
      await shot(page, "S09_assign_role_modal_overprivilege");
      await page.getByRole("button", { name: "Lưu" }).click();
      await page.locator(".toast").waitFor();
      await page.waitForTimeout(500);
      const rowTxt = await page.locator("tr", { hasText: "Đỗ Thị F" }).innerText();
      check("S09b role badge updated after save (auditor/Kiểm toán)", /Kiểm toán/.test(rowTxt), rowTxt.replace(/\s+/g, " "));
      await shot(page, "S09b_assign_role_after_save");
      // own roles untick disabled
      await selfRow.getByRole("button", { name: "Vai trò", exact: true }).click();
      await page.waitForSelector(".modal .check");
      const umLbl = page.locator(".modal .check", { hasText: "user-manager" });
      check("own roles: cannot untick current role (disabled + note)", (await umLbl.locator("input").isDisabled()) && /không thể tự gỡ/.test(await umLbl.innerText()), await umLbl.innerText());
      await page.getByRole("button", { name: "Hủy" }).click();
      // roles tab
      await page.locator(".tabs").getByRole("button", { name: "Vai trò", exact: true }).click();
      await page.waitForSelector("tbody tr");
      check("user-manager roles tab: no + Thêm vai trò / Sửa / Xóa", (await count(page, "button", "+ Thêm vai trò")) === 0 && (await count(page, "button", "Sửa")) === 0 && (await count(page, "button", "Xóa")) === 0);
      await ctx.close();
    }

    // ---- auditor ----
    {
      const { ctx, page } = await login(browser, "20225002@sis.hust.edu.vn", "Auditor@2026");
      await page.waitForSelector("tbody tr");
      await page.locator(".pagination select").selectOption("20");
      await page.waitForTimeout(500);
      check("auditor tabs", (await tabNames(page)).join("|") === "Người dùng|Vai trò|Hồ sơ của tôi");
      const any = (await count(page, "button", "+ Thêm người dùng")) + (await count(page, "button", "Sửa")) + (await count(page, "button", "Khóa")) + (await count(page, "button", "Mở khóa")) + (await count(page, "button", "Xóa")) + (await page.locator("tbody").getByRole("button", { name: "Vai trò", exact: true }).count());
      check("auditor: read-only users table (no action buttons)", any === 0, String(any));
      await shot(page, "S05b_auditor_users_readonly");
      await ctx.close();
    }

    // ---- S06 + S16 member ----
    {
      const { ctx, page } = await login(browser, "20225003@sis.hust.edu.vn", "Member@2026");
      const tabs = await tabNames(page);
      check("S06 member: only 'Hồ sơ của tôi' tab", tabs.join("|") === "Hồ sơ của tôi", tabs.join("|"));
      const prof = await page.locator(".card").innerText();
      check("S06 member: no effective permissions listed", /Không có quyền quản trị nào/.test(prof));
      await shot(page, "S06_member_profile_only");
      // S16: console fetch POST /users as member
      const result = await page.evaluate(async () => {
        const token = sessionStorage.getItem("rbac_token");
        const res = await fetch("http://localhost:3001/api/v1/users", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email: "hack@x.vn", fullName: "Hack", password: "Hack@2026", roleIds: [] }),
        });
        return { status: res.status, body: await res.json() };
      });
      fs.writeFileSync(path.join(__dirname, "results", "S16_member_console_fetch.txt"), `${result.status} ${JSON.stringify(result.body, null, 2)}\n`);
      check("S16 member console fetch POST /users -> 403 FORBIDDEN", result.status === 403 && result.body.error.code === "FORBIDDEN", `${result.status} ${result.body.error.code}`);
      await ctx.close();
    }

    // ---- S14: mobile ----
    {
      const { ctx, page } = await login(browser, "20225000@sis.hust.edu.vn", "Admin@2026", { viewport: { width: 375, height: 812 } });
      await page.waitForSelector("tbody tr");
      const sw = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth, wrap: (() => { const w = document.querySelector(".table-wrap"); return w ? [w.scrollWidth, w.clientWidth] : null; })() }));
      check("S14 mobile: page itself does not overflow horizontally; table-wrap scrolls", sw.doc <= sw.win + 1 && sw.wrap[0] > sw.wrap[1], JSON.stringify(sw));
      const small = await page.evaluate(() => [...document.querySelectorAll("button")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5); }).map((b) => b.innerText).slice(0, 10));
      check("S14 mobile: buttons >= 44x44", small.length === 0, small.join(","));
      await shot(page, "S14_mobile_375px");
      await page.getByRole("button", { name: "+ Thêm người dùng" }).click();
      const mw = await page.locator(".modal").evaluate((m) => m.getBoundingClientRect().width / window.innerWidth);
      check("S14 mobile modal ~95% width", mw > 0.9 && mw <= 0.96, mw.toFixed(2));
      await shot(page, "S14b_mobile_modal");
      await ctx.close();
    }
  } finally {
    if (browser) await browser.close();
    staticServer.close();
    server.kill();
    await new Promise((r) => setTimeout(r, 1000));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(__dirname, "results", "ui-check-output.txt"), checks.map((c) => `${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.extra ? "  -> " + c.extra : ""}`).join("\n") + "\n");
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} UI checks passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
