// The lists view: spaces and agents in one block, under tabs or one above the other.
const { test } = require("node:test");
const assert = require("node:assert"); // loose: the loader runs modules in their own realm
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const runtime = path.join(__dirname, "../../mods/better-sidebar");

function element() {
  const node = { nodes: [], handlers: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "child") return (c) => (target.nodes.push(c), proxy);
      if (key === "children") return (c) => (target.nodes.push(...c), proxy);
      if (key === "when") return (c, build) => (c && build(proxy), proxy);
      return (...args) => {
        if (key === "id") target.id = args[0];
        if (key === "on_click") target.handlers.click = args[0];
        if (key === "tooltip") target.tip = args[0];
        return proxy;
      };
    },
  });
  return proxy;
}

async function harness({ settings = {}, tab = null, panes = [], sharedValues = {}, saved = {}, exec = async () => ({ code: 1, stdout: "" }) } = {}) {
  const pending = [];
  const stored = { "lists.tab": tab, ...saved };
  const live = { order: [] };
  const tabOf = (id) => ({ id, name: id });
  const spaces = [
    { id: "shop", name: "shop", folder: "/shop", tabs: [tabOf("a"), tabOf("b"), tabOf("d")] },
    { id: "docs", name: "docs", folder: "/docs", tabs: [tabOf("c")] },
  ];
  const agent = (address, space, tab, status) => ({
    address,
    space,
    space_name: space,
    tab,
    tab_name: { a: "1", b: "2", c: "1" }[tab],
    program: { name: "Claude Code" },
    status,
    pane: `p-${address}`,
    seq: 1,
  });
  const agents = [agent("t1", "shop", "a", "idle"), agent("t2", "docs", "c", "done"), agent("t3", "shop", "b", "blocked")];
  live.agents = agents;
  const cx = { notify() {}, stop_propagation() {}, timer: { every() {}, after() {} }, focus_handle: () => ({}), spawn: (fn) => pending.push(fn(cx)) };
  const context = {
    Date, JSON, Map, Set, Math, console,
    View: class {},
    div: element, svg: (p) => element().child(`svg:${p}`), image: (p) => element().child(`image:${p}`), v_flex: element, h_flex: element,
    Popover: { new: (id) => element().id(id) },
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    spaces: () => spaces,
    agents: () => agents,
    terminals: () => live.terminals ?? [],
    panes: () => panes,
    focused: () => null,
    machines: () => [],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    layout: () => ({ id: "sidebar", size: { px: 268 } }),
    window: () => ({ active: true, platform: "macos" }),
    props: () => ({ view: "lists" }),
    shared: (k) => sharedValues[k],
    setShared() {},
    setAgentOrder: (list) => (live.order = [...list]),
    run() {},
    openOverlay() {},
    hc: async () => ({ code: 0, stdout: '{"machines":[]}' }),
    checking: () => false,
    watchFolder: async () => { throw Error("No watcher in tests"); },
    exec,
    appHome: () => "/app",
    readTextFile: async () => JSON.stringify({ settings }),
    localStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = v), removeItem: (k) => delete stored[k] },
  };
  vm.createContext(context);
  // Each file in its own scope, as a module is; its exports become globals for the next.
  for (const file of ["settings.js", "defaults.js", "git/pr-status.js", "git/checkouts.js", "views/find-node.js", "views/ui.js", "views/spaces.js", "views/agents.js", "views/idle.js", "views/lists.js"]) {
    const source = fs.readFileSync(path.join(runtime, file), "utf8").replace(/^import\s+[\s\S]*?;\n/gm, "");
    const names = [...source.matchAll(/^export (?:async )?(?:class|function|const) (\w+)/gm)].map((m) => m[1]);
    vm.runInContext(`Object.assign(globalThis, (() => { ${source.replaceAll("export ", "")}\nreturn { ${names.join(", ")} }; })());`, context);
  }
  const mod = new context.Lists();
  mod.init({}, cx);
  while (pending.length) await Promise.all(pending.splice(0));
  return { mod, live, stored, cx, context };
}

const find = (node, id) => (node?.id === id ? node : node?.nodes?.map((n) => find(n, id)).find(Boolean));
const ids = (node, out = []) => (node?.id && out.push(node.id), (node?.nodes ?? []).forEach((n) => ids(n, out)), out);
const text = (node) => (typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" "));

test("Spaces shows each space's tabs beneath it, as their agents where they have any, and next-agent keys follow that order", async () => {
  const { mod, live } = await harness();
  const drawn = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d|tab-\w)$/.test(id));
  assert.deepEqual(drawn, ["space-shop", "ag-t1", "ag-t3", "tab-d", "space-docs", "ag-t2"]);
  // Its tab's title, then its program, quietly.
  assert.match(text(find(mod.render(), "ag-t1")), /^\s*1\s+Claude Code/);
  assert.deepEqual(live.order, ["t1", "t3", "t2"]);
});

test("the Agents tab counts agents, and picking a tab keeps it", async () => {
  const { mod, stored, cx } = await harness();
  const root = mod.render();
  assert.match(text(find(root, "lists-tab-agents")), /Agents 3/);
  assert.equal(find(root, "lists-tab-unread"), undefined);
  find(root, "lists-tab-agents").handlers.click({}, cx);
  assert.equal(stored["lists.tab"], "agents");
});

test("the tab picked last comes back, and an old Unread one falls back to Spaces", async () => {
  assert.ok(find((await harness({ tab: "unread" })).mod.render(), "space-shop"));
  const { mod } = await harness({ tab: "agents" });
  const root = mod.render();
  assert.ok(find(root, "ag-list"));
  assert.equal(find(root, "space-shop"), undefined);
});

test("combined off puts spaces above agents, without tabs", async () => {
  const { mod } = await harness({ settings: { combined: false } });
  const root = mod.render();
  assert.equal(find(root, "lists-tab-spaces"), undefined);
  assert.ok(find(root, "space-shop"));
  assert.ok(find(root, "ag-list"));
  assert.equal(find(root, "space-agents-shop"), undefined);
});

test("in Spaces a pinned agent sits above every space", async () => {
  const { mod, live } = await harness();
  live.agents.find((a) => a.address === "t3").pinned = true;
  const drawn = ids(mod.render()).filter((id) => /^ag-t\d$/.test(id));
  assert.deepEqual(drawn, ["ag-t3", "ag-t1", "ag-t2"]);
  const order = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d)$/.test(id));
  assert.deepEqual(order, ["ag-t3", "space-shop", "ag-t1", "space-docs", "ag-t2"]);

});

test("a mod's tab shows its pane's own published icon before the mod's, in colour when it says so", async () => {
  const panes = [{ pane: "pd", tab: "d", mod: "better-files" }];
  const modIcons = { "better-files": "mods/better-files/icons/file.svg" };
  const { mod } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { pd: { icon: "mods/better-icons/icons/javascript.svg", color: true } } },
  });
  const row = text(find(mod.render(), "tab-d"));
  assert.match(row, /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.doesNotMatch(row, /svg:mods\/better-files/);
  const { mod: plain } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { pd: { icon: "mods/better-changes/icons/file.svg" } } },
  });
  assert.match(text(find(plain.render(), "tab-d")), /svg:mods\/better-changes\/icons\/file\.svg/);
  const { mod: other } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { p9: { icon: "mods/better-icons/icons/javascript.svg", color: true } } },
  });
  assert.match(text(find(other.render(), "tab-d")), /svg:mods\/better-files\/icons\/file\.svg/);
});

test("a split mod tab shows the head any of its panes published", async () => {
  const { mod } = await harness({
    panes: [
      { pane: "pa", tab: "d", mod: "branch-pr" },
      { pane: "pd", tab: "d", mod: "better-files" },
    ],
    sharedValues: {
      "mod-icons": { "branch-pr": "mods/branch-pr/pull-request.svg" },
      "pane-heads": { pd: { icon: "mods/better-icons/icons/javascript.svg", color: true } },
    },
  });
  const row = text(find(mod.render(), "tab-d"));
  assert.match(row, /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.doesNotMatch(row, /pull-request/);
});

test("an Agents row (the idle agent manager's) reads its space, then its tab", async () => {
  const { mod } = await harness({ tab: "agents" });
  assert.match(text(find(mod.render(), "ag-t1")), /^\s*shop\s+·\s+a/);
});

test("a mod's tab shows the icon the mod publishes, and a tab with neither keeps the gap", async () => {
  const { mod } = await harness({
    panes: [{ pane: "pd", tab: "d", mod: "better-files" }],
    sharedValues: { "mod-icons": { "better-files": "mods/better-files/icons/file.svg" } },
  });
  assert.match(text(find(mod.render(), "tab-d")), /svg:mods\/better-files\/icons\/file\.svg/);
  const { mod: bare } = await harness();
  assert.doesNotMatch(text(find(bare.render(), "tab-d")), /svg:/);
});

test("the Spaces tab offers the space sort beside New space, and Agents its own sort", async () => {
  const { mod } = await harness({ tab: "spaces" });
  const tree = mod.render();
  assert.ok(find(tree, "space-sort-menu"), "space sort on Spaces");
  assert.ok(find(tree, "space-new"));
  const { mod: agentsTab } = await harness({ tab: "agents" });
  const other = agentsTab.render();
  assert.equal(find(other, "space-sort-menu"), undefined);
  assert.ok(find(other, "ag-sort"));
});

test("combined render reuses one spaces/panes snapshot and shared icon maps across plain tabs", async () => {
  const manySpaces = Array.from({ length: 10 }, (_, i) => ({
    id: `s${i}`,
    name: `space-${i}`,
    folder: `/repo-${i}`,
    tabs: [
      { id: `ag${i}`, name: `agent-${i}` },
      { id: `pl${i}`, name: `plain-${i}` },
    ],
  }));
  const manyAgents = Array.from({ length: 10 }, (_, i) => ({
    address: `a${i}`,
    space: `s${i}`,
    space_name: `space-${i}`,
    tab: `ag${i}`,
    tab_name: `agent-${i}`,
    program: { name: "Claude Code" },
    status: "idle",
    pane: `pa${i}`,
    seq: i,
  }));
  const manyPanes = Array.from({ length: 10 }, (_, i) => ({
    pane: `pp${i}`,
    tab: `pl${i}`,
    mod: "better-files",
  }));
  const sharedValues = {
    "mod-icons": { "better-files": "mods/better-files/icons/file.svg" },
    "pane-heads": { pp0: { icon: "mods/better-icons/icons/javascript.svg", color: true } },
  };
  const { mod, context } = await harness({ panes: manyPanes, sharedValues });
  context.spaces = () => manySpaces;
  context.agents = () => manyAgents;
  for (const s of manySpaces) mod.spaces.shown.add(s.id);
  const counts = { spaces: 0, panes: 0, agents: 0, terminals: 0, focused: 0, shared: 0 };
  for (const name of Object.keys(counts)) {
    const orig = context[name];
    context[name] = (...args) => {
      counts[name]++;
      return orig(...args);
    };
  }
  const tree = mod.render();
  assert.deepEqual(counts, { spaces: 1, panes: 1, agents: 1, terminals: 1, focused: 1, shared: 6 });
  assert.equal(mod.spaces.renderFrame, null);
  assert.match(text(find(tree, "tab-pl0")), /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.match(text(find(tree, "tab-pl1")), /svg:mods\/better-files\/icons\/file\.svg/);
});

test("combined render replaces a stale spaces renderFrame left by an interrupted pass", async () => {
  const { mod, context } = await harness({
    panes: [
      { pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop" },
      { pane: "p-d", terminal: "t4", tab: "d", cwd: "/shop", program: { name: "fish", shell: true } },
    ],
  });
  context.spaces = () => [
    {
      id: "shop",
      name: "shop",
      folder: "/shop",
      tabs: [
        { id: "a", name: "a" },
        { id: "d", name: "shop fish" },
      ],
    },
  ];
  mod.spaces.renderFrame = {
    sp: [{ id: "shop", name: "stale-shop", folder: "/shop", tabs: [{ id: "a", name: "a" }] }],
    ps: [{ pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop" }],
    ms: [],
    sort: { id: "manual" },
    colors: {},
    folderBySpace: new Map([["shop", "/shop"]]),
    branchBySpace: new Map(),
    checkoutKeyBySpace: new Map([["shop", '[null,"/shop"]']]),
    statusBySpace: new Map(),
  };
  const tree = mod.render();
  assert.equal(mod.spaces.renderFrame, null);
  assert.ok(find(tree, "tab-d"), "new plain terminal tab appears instead of stale renderFrame");
  assert.ok(!text(tree).includes("stale-shop"));
});


// The idle agent manager's sessions that aren't running, placed by the space they ran in.
const session = (id, kind, space, extra = {}) => ({ id, kind, space, cwd: `/w/${id}`, cwd_ok: true, updated: 1, machine: null, off: true, prompt: `p-${id}`, ...extra });
const withSessions = (mod, list) => {
  mod.idle.offline = { "": list };
  mod.idle.running = {};
  mod.idle.cloud = { sessions: [], error: null }; // the harness's exec fails
  mod.idle.folded.delete("off-closed"); // folded by default
};
const offIds = (root) => ids(root).filter((id) => /^(space-(shop|docs|gone)$|off$|off-|closed-|ag-t)/.test(id) && !/^off-(hide|del|show)-/.test(id));

test("Spaces puts a space's interrupted sessions and a folded Closed row under its tabs, the rest in Offline", async () => {
  const { mod, cx } = await harness();
  withSessions(mod, [
    session("i1", "interrupted", "shop"),
    session("c1", "closed", "shop"),
    session("c2", "closed", "shop"),
    session("c3", "closed", "gone"),
    session("c4", "closed", ""),
  ]);
  // A space Herdr no longer lists is kept as a row, from the first look.
  const root = mod.render();
  assert.deepEqual(offIds(root), [
    "space-shop", "ag-t1", "ag-t3", "off-|i1", "closed-shop",
    "space-docs", "ag-t2",
    "space-gone", "closed-gone",
    "off", "off-closed", "off-|c4",
  ]);
  assert.match(text(find(root, "closed-shop")), /Closed\s+2/);
  assert.match(text(find(root, "closed-gone")), /Closed\s+1/);
  find(root, "closed-gone").handlers.click({}, cx);
  assert.ok(offIds(mod.render()).includes("off-|c3"));
  // Opened, its sessions follow it, and it stays open.
  find(root, "closed-shop").handlers.click({}, cx);
  const open = offIds(mod.render());
  assert.deepEqual(open.slice(open.indexOf("closed-shop"), open.indexOf("space-docs")), ["closed-shop", "off-|c1", "off-|c2"]);
});

test("hiding a session in one tab hides it in the other", async () => {
  const { mod, cx } = await harness();
  withSessions(mod, [session("i1", "interrupted", "shop")]);
  mod.idle.hide({ id: "i1", machine: null });
  assert.equal(find(mod.render(), "off-|i1"), undefined);
  find(mod.render(), "lists-tab-agents").handlers.click({}, cx);
  assert.equal(find(mod.render(), "off-|i1"), undefined);
});

test("Agents grouped by space places sessions the same way; by priority they all go to Offline", async () => {
  const sessions = [session("i1", "interrupted", "shop"), session("c1", "closed", "docs"), session("c4", "closed", "")];
  const grouped = await harness({ tab: "agents", sharedValues: { "agents.sort": "grouped" } });
  withSessions(grouped.mod, sessions);
  const g = offIds(grouped.mod.render());
  assert.ok(g.indexOf("off-|i1") < g.indexOf("closed-docs"));
  assert.ok(g.indexOf("closed-docs") < g.indexOf("off"));
  assert.deepEqual(g.slice(g.indexOf("off")), ["off", "off-closed", "off-|c4"]);
  const byPriority = await harness({ tab: "agents" });
  withSessions(byPriority.mod, sessions);
  const p = offIds(byPriority.mod.render());
  assert.equal(p.indexOf("closed-docs"), -1);
  assert.deepEqual(p.slice(p.indexOf("off")), ["off", "off-int", "off-|i1", "off-closed", "off-|c1", "off-|c4"]);
});

test("a space folds from its chevron: its tabs and sessions hide, its agents keep their next-agent place", async () => {
  const { mod, live, stored, cx } = await harness();
  withSessions(mod, [session("i1", "interrupted", "shop")]);
  const root = mod.render();
  assert.match(text(find(root, "space-fold-shop")), /svg:.*chevron-down/);
  find(root, "space-fold-shop").handlers.click({}, cx);
  assert.deepEqual(JSON.parse(stored["lists.folded"]), ["shop"]);
  const folded = mod.render();
  assert.deepEqual(offIds(folded).filter((id) => !/^off$|^off-/.test(id) || id === "off-|i1"), ["space-shop", "space-docs", "ag-t2"]);
  // Folded, it says how many rows it hides: two agents, a plain tab and a session.
  assert.match(text(find(folded, "space-fold-shop")), /^\s*4\s+svg:.*chevron-right/);
  assert.deepEqual(live.order, ["t1", "t3", "t2"]);
  find(folded, "space-fold-shop").handlers.click({}, cx);
  assert.ok(find(mod.render(), "ag-t1"));
});

test("a session clicked to resume leaves the list at once, before the next read", async () => {
  const { mod, cx } = await harness();
  withSessions(mod, [session("i1", "interrupted", "shop")]);
  find(mod.render(), "off-|i1").handlers.click({}, cx);
  assert.equal(find(mod.render(), "off-|i1"), undefined);
  // Once it runs, the read says so and the hold isn't needed.
  mod.idle.running = { "": ["i1"] };
  mod.render();
  assert.equal(mod.idle.opening.size, 0);
});

test("a Claude agent starting or stopping reads the sessions again", async () => {
  const { mod, live } = await harness();
  let reads = 0;
  mod.idle.refreshOffline = () => reads++;
  live.agents.forEach((a) => (a.program.key = "claude"));
  mod.idle.claudeAgents = mod.idle.claudeSignature();
  assert.equal(mod.idle.claudeSignature(), mod.idle.claudeAgents);
  live.agents.pop();
  assert.notEqual(mod.idle.claudeSignature(), mod.idle.claudeAgents);
});

test("in Spaces a hovered Claude agent offers Delete, which takes a second click", async () => {
  const { mod, live, cx } = await harness();
  live.agents.forEach((a) => (a.program.key = a.address === "t1" ? "claude" : "shell"));
  assert.equal(find(mod.render(), "del-t1"), undefined);
  mod.agents.hovered = "t1";
  let killed = [];
  mod.idle.killSession = (a) => killed.push(a.address);
  find(mod.render(), "del-t1").handlers.click({}, { ...cx, stop_propagation() {} });
  assert.deepEqual(killed, []);
  assert.match(text(find(mod.render(), "del-t1")), /Confirm delete/);
  find(mod.render(), "del-t1").handlers.click({}, { ...cx, stop_propagation() {} });
  assert.deepEqual(killed, ["t1"]);
  // Not a Claude agent: nothing to delete.
  mod.agents.hovered = "t3";
  assert.equal(find(mod.render(), "del-t3"), undefined);
});

test("in Spaces a hovered Claude agent offers Close beside Delete, which takes a second click", async () => {
  const { mod, live, cx } = await harness();
  live.agents.forEach((a) => (a.program.key = a.address === "t1" ? "claude" : "shell"));
  mod.agents.hovered = "t1";
  const closed = [];
  mod.idle.closeSession = (a) => closed.push(a.address);
  const root = mod.render();
  assert.ok(find(root, "del-t1"));
  find(root, "close-t1").handlers.click({}, { ...cx, stop_propagation() {} });
  assert.deepEqual(closed, []);
  const armed = mod.render();
  assert.match(text(find(armed, "close-t1")), /Confirm close/);
  assert.equal(find(armed, "del-t1"), undefined);
  find(armed, "close-t1").handlers.click({}, { ...cx, stop_propagation() {} });
  assert.deepEqual(closed, ["t1"]);
});

test("a sub-agent in its own tab is listed only under its parent, not again as its tab", async () => {
  const { mod, live } = await harness();
  live.terminals = [{ address: "t1", state: "live" }, { address: "t3", parent: "t1", state: "live" }];
  const drawn = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d|tab-\w)$/.test(id));
  assert.deepEqual(drawn, ["space-shop", "ag-t1", "tab-d", "space-docs", "ag-t2"]);
  assert.match(text(find(mod.render(), "space-shop")), /./);
});

// The machines' answers to `offline.py refresh`, each given when the test says.
function answering(context) {
  const calls = [];
  context.exec = (cmd, args, { on } = {}) => new Promise((done) => calls.push({ on: on ?? "", what: args[3], done: (sessions) => done({ code: 0, stdout: JSON.stringify({ sessions, running: [], bridges: [] }) }) }));
  return calls;
}
const settle = () => new Promise((r) => setImmediate(r));

test("a machine that doesn't answer holds up no other, and one asked again meanwhile is read once more", async () => {
  const { mod, cx, context } = await harness();
  const idle = mod.idle;
  idle.src = "script";
  context.machines = () => [{ name: "slow", layout: "ready" }];
  const calls = answering(context);
  const spawning = { ...cx, spawn: (fn) => fn(cx) };
  idle.refreshOffline(spawning);
  await settle();
  assert.deepEqual(calls.map((c) => c.on), ["", "slow"]);
  calls[0].done([session("c1", "closed", "shop")]);
  await settle();
  idle.refreshOffline(spawning);
  await settle();
  // This machine is read again; the slow one still has its first read.
  assert.deepEqual(calls.map((c) => c.on), ["", "slow", ""]);
  calls[2].done([session("c2", "closed", "shop")]);
  calls[1].done([]);
  await settle();
  assert.deepEqual(calls.map((c) => c.on), ["", "slow", "", "slow"]);
  assert.deepEqual(Array.from(idle.offline[""], (s) => s.id), ["c2"]);
  calls[3].done([]);
  await settle();
  assert.equal(idle.refreshing.size, 0);
});

test("a deleted session stays away when a list read before the delete arrives; a failed delete brings it back", async () => {
  const { mod, context } = await harness();
  const s = session("c1", "closed", "shop");
  withSessions(mod, [s]);
  mod.idle.src = "script";
  let answer;
  context.exec = () => new Promise((done) => (answer = done));
  context.notify = () => {};
  mod.idle.remove(s);
  withSessions(mod, [s]);
  assert.equal(mod.idle.offlineItems().length, 0);
  answer({ code: 1, stdout: "", stderr: "session is running" });
  await settle();
  assert.equal(mod.idle.offlineItems().length, 1);
});

test("a claude.ai read that crashes keeps the last list and says why", async () => {
  const { mod, cx, context } = await harness();
  mod.idle.cloud = { sessions: [{ id: "cse_1" }], error: null };
  mod.idle.cloudBusy = false;
  context.exec = async () => ({ code: 1, stdout: "", stderr: "Traceback\nValueError: no JSON" });
  mod.idle.refreshCloud({ ...cx, spawn: (fn) => fn(cx) });
  await settle();
  assert.equal(mod.idle.cloud.sessions.length, 1);
  assert.equal(mod.idle.cloud.error, "ValueError: no JSON");
});

const click = { stop_propagation() {}, notify() {}, timer: { after() {} } };
const hiddenKeys = (stored) => JSON.parse(stored["idle.offHidden"] ?? "[]").sort();
const fromOffline = (mod) => {
  const all = offIds(mod.render());
  return all.slice(all.indexOf("off"));
};

test("hidden sessions of every kind and space are in a folded Hidden group, last in Offline, and Show brings one back", async () => {
  for (const tab of ["spaces", "agents"]) {
    const { mod, stored } = await harness({ tab, sharedValues: { "agents.sort": "grouped" } });
    withSessions(mod, [session("i1", "interrupted", "shop", { updated: 3 }), session("c1", "closed", "", { updated: 2 }), session("c2", "closed", "", { updated: 1 })]);
    mod.idle.cloud = { sessions: [{ id: "cse_1", kind: "remote", off: true, machine: null, title: "web", updated: 1 }], error: null };
    assert.equal(find(mod.render(), "off-hidden"), undefined);
    for (const id of ["i1", "c1"]) mod.idle.hide({ id, machine: null });
    mod.idle.hide(mod.idle.cloud.sessions[0]);
    // Folded to start with; the Offline header counts only what is shown.
    assert.deepEqual(fromOffline(mod), ["off", "off-closed", "off-|c2", "off-hidden"]);
    assert.match(text(find(mod.render(), "off")), /Offline\s+1/);
    assert.match(text(find(mod.render(), "off-hidden")), /Hidden\s+3/);
    find(mod.render(), "off-hidden").handlers.click({}, click);
    assert.equal(JSON.parse(stored["idle.offFold"])["off-hidden"], false);
    assert.deepEqual(fromOffline(mod), ["off", "off-closed", "off-|c2", "off-hidden", "off-|i1", "off-|c1", "off-|cse_1"]);
    // Hovered, a hidden row has Show in place of x; Delete stays.
    for (const key of ["|i1", "|cse_1"]) {
      mod.idle.hovered = `off-${key}`;
      const row = find(mod.render(), `off-${key}`);
      assert.ok(find(row, `off-show-${key}`));
      assert.equal(find(row, `off-hide-${key}`), undefined);
      assert.equal(Boolean(find(row, `off-del-${key}`)), key === "|i1");
      find(row, `off-show-${key}`).handlers.click({}, click);
    }
    assert.deepEqual(hiddenKeys(stored), ["|c1"]);
    const back = offIds(mod.render());
    assert.ok(back.indexOf("off-|i1") < back.indexOf("off"), "under its space again");
    assert.deepEqual(back.slice(back.indexOf("off")), ["off", "off-closed", "off-|c2", "off-remote", "off-|cse_1", "off-hidden", "off-|c1"]);
  }
});

test("folds saved before there was a Hidden group leave it folded, and a saved open one stays open", async () => {
  const old = JSON.stringify({ off: false, "off-int": false, "off-closed": false, "off-remote": false });
  const { mod } = await harness({ saved: { "idle.offFold": old, "idle.offHidden": '["|c1"]' } });
  withSessions(mod, [session("c1", "closed", "")]);
  assert.deepEqual(fromOffline(mod), ["off", "off-hidden"]);
  const open = await harness({ saved: { "idle.offFold": '{"off-hidden":false}', "idle.offHidden": '["|c1"]' } });
  withSessions(open.mod, [session("c1", "closed", "")]);
  assert.deepEqual(fromOffline(open.mod), ["off", "off-hidden", "off-|c1"]);
});

test("folds brought over from the old mod leave Hidden folded", async () => {
  const { mod, context, cx } = await harness();
  mod.idle.folded = new Set(["off-hidden"]);
  context.localStorage.removeItem("idle.migrated");
  context.readTextFile = async () => JSON.stringify({ offFold: JSON.stringify({ off: false, "off-closed": true }) });
  let done;
  mod.idle.migrate({ ...cx, spawn: (fn) => (done = fn(cx)) });
  await done;
  assert.ok(mod.idle.folded.has("off-hidden"));
  assert.ok(mod.idle.folded.has("off-closed"));
});

test("Offline shows when every session in it is hidden", async () => {
  const { mod } = await harness();
  withSessions(mod, [session("c1", "closed", "shop")]);
  assert.equal(find(mod.render(), "off"), undefined);
  mod.idle.hide({ id: "c1", machine: null });
  const root = mod.render();
  assert.deepEqual(fromOffline(mod), ["off", "off-hidden"]);
  assert.match(text(find(root, "off")), /Offline\s+0/);
  // Its space has nothing left to count.
  assert.equal(find(root, "closed-shop"), undefined);
});

test("Show removes the key of every machine's copy", async () => {
  const { mod, stored } = await harness();
  const copy = (machine, updated) => session("c1", "closed", "", { machine, updated });
  mod.idle.hide(copy(null));
  mod.idle.hide(copy("vps"));
  mod.idle.hide(copy("off-now"));
  mod.idle.hide({ id: "c2", machine: null });
  mod.idle.offline = { "": [copy(null, 1)], vps: [copy("vps", 2)] };
  mod.idle.folded.delete("off-hidden");
  mod.idle.hovered = "off-vps|c1";
  find(mod.render(), "off-show-vps|c1").handlers.click({}, click);
  assert.deepEqual(hiddenKeys(stored), ["|c2"]);
});

test("a hidden session that runs again is unhidden, and the others stay hidden", async () => {
  const { mod, cx, context, stored } = await harness();
  for (const s of [{ id: "c1", machine: null }, { id: "c1", machine: "vps" }, { id: "c2", machine: "gone" }]) mod.idle.hide(s);
  mod.idle.src = "script";
  context.exec = async () => ({ code: 0, stdout: JSON.stringify({ sessions: [], running: ["c1"], bridges: [] }) });
  await mod.idle.refreshMachine("", cx);
  assert.deepEqual(hiddenKeys(stored), ["gone|c2"]);
});

test("auto_restore runs refresh by default and only list when off, from the very first read", async () => {
  const record = (calls) => async (_cmd, args) => (args[1] === "-c" && calls.push(args[3]), { code: 1, stdout: "" });
  for (const [settings, what] of [[{}, "refresh"], [{ auto_restore: false }, "list"]]) {
    const calls = [];
    await harness({ settings, exec: record(calls) });
    await settle();
    assert.deepEqual(calls, [what]);
  }
});

test("with auto_restore off a cut-off session doesn't say it is waiting to restore", async () => {
  for (const [settings, reason] of [[{}, "waiting to restore"], [{ auto_restore: false }, "not restored automatically"]]) {
    const { mod } = await harness({ settings });
    await settle();
    withSessions(mod, [session("i1", "interrupted", "shop", { reason: "waiting to restore" })]);
    assert.ok(find(mod.render(), "off-|i1").tip.split("\n").includes(reason));
  }
});
