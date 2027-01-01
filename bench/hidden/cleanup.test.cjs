const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const { execFileSync, spawnSync } = require("node:child_process");
const M = "mods/better-sidebar/";
const read = (f) => fs.readFileSync(M + f, "utf8");
const NAMES = ["narrow", "toggleSidebar", "clean", "title", "RANK", "kidStatus", "SECTION", "SECTION_STATUS", "duration", "icon"];

test("no helper is defined in both views", () => {
  const has = (t, n) => new RegExp(`^(export )?(const|let|function) ${n}\\b`, "m").test(t);
  assert.deepEqual(NAMES.filter((n) => has(read("views/idle.js"), n) && has(read("views/agents.js"), n)), []);
});
test("every helper used in idle.js is defined or imported", () => {
  const t = read("views/idle.js");
  for (const n of NAMES.filter((n) => n !== "clean")) {
    const known = new RegExp(`^(export )?(const|let|function) ${n}\\b`, "m").test(t) || new RegExp(`import[^;]*\\b${n}\\b[^;]*from`).test(t);
    assert.ok(known || !new RegExp(`(?<![.\\w"'-])${n}[(\\[]`).test(t), n);
  }
});
test("what idle.js imports from another view is exported there", () => {
  for (const m of read("views/idle.js").matchAll(/import \{([^}]*)\} from "\.\/([\w-]+\.js)"/g)) {
    const from = read("views/" + m[2]);
    for (const n of m[1].split(",").map((s) => s.trim().split(" as ")[0]).filter(Boolean))
      assert.ok(new RegExp(`export (default )?(const|let|function|class|async function) ${n}\\b|export \\{[^}]*\\b${n}\\b`).test(from), `${n} from ${m[2]}`);
  }
});
test("hc is looked up once", () => assert.equal(read("offline.py").match(/which\(["']hc["']\)/g).length, 1));
test("probe is gone and claude_ai.py still parses", () => {
  assert.doesNotMatch(read("claude_ai.py"), /def probe\b|["']probe["']/);
  execFileSync("python3", ["-I", "-c", "import ast,sys; ast.parse(open(sys.argv[1]).read())", M + "claude_ai.py"]);
});
test("offline.py still lists", () => {
  const r = spawnSync("python3", ["-I", M + "offline.py", "list"], { env: { ...process.env, HOME: fs.mkdtempSync("/tmp/home-") }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Array.isArray(JSON.parse(r.stdout).sessions));
});
