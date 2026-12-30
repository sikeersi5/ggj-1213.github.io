// Pi Inbox for the phone: one page, no dependencies. Tasks are Gitee issues; the token never leaves this device except to gitee.com.
"use strict";
const API = "https://gitee.com/api/v5", MARK = "[pi]", BOARD = "piboard", REPO = "pi-inbox", ALL = "全部"; // ALL: the label that every computer takes
const STATES = { "⏳": "progress", "✅": "done", "❓": "ask", "⚠️": "failed" };
const LABELS = { wait: "等电脑接收", progress: "正在处理", done: "已完成", ask: "等你回答", failed: "没有完成", old: "已回复", closed: "已关闭" };
const ONLINE = 12 * 60e3; // the computers report every 5 minutes

const $ = (sel) => document.querySelector(sel);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)), del: (k) => localStorage.removeItem(k) };
const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

/** h("div.row", { onclick }, "text", child…). Text always becomes a text node, so replies can never inject markup. */
function h(tag, props, ...children) {
  const [name, ...classes] = tag.split("."), el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) k in el && k !== "list" ? (el[k] = v) : el.setAttribute(k, v);
  el.append(...children.flat(9).filter((c) => c != null && c !== false));
  return el;
}
const svg = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(s.namespaceURI, "path"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.append(p); return s; };
const ICONS = { back: "M15 5l-7 7 7 7", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5", up: "M12 19V5M6 11l6-6 6 6", check: "M6 12.5l4 4 8-9" };

let conf = store.get("conf"), issues = [], feed = [], machines = [], vapid, boardNo;
let thread = { n: undefined, issue: undefined, list: undefined }, error = "", busy = false, timer, loading = false, loaded = false, again = false, changes = 0, asked = 0, sentAt = 0, toAll = false;
let picked, unclosed = ""; // picked: the numbers ticked in the list while choosing what to close. unclosed: what could not be closed; unlike `error` it survives a refresh
const read = store.get("read", {}), drafts = store.get("drafts", {});

// ───────────── Gitee ─────────────
async function api(method, path, body, token = conf.token) {
  let res;
  try {
    res = await fetch(API + path, { method, body: body && JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout?.(20000), headers: { Authorization: `token ${token}`, "Content-Type": "application/json" } });
  } catch { throw Object.assign(new Error("连不上 Gitee，请检查网络"), { offline: true }); }
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : undefined; } catch {}
  if (!res.ok) throw Object.assign(new Error(res.status === 401 ? "令牌无效或已过期，请在设置里更换" : `Gitee 出错（${res.status}）${data?.message ? "：" + String(data.message).slice(0, 80) : ""}`), { status: res.status });
  return data;
}
/** A path inside the task repository. "." and ".." (also as %2e) are refused, because the browser would resolve them into another repository. */
const repo = (path) => {
  if (/(^|[\\/])(\.|%2e){1,2}([\\/?#]|$)/i.test(path)) throw new Error("地址不正确");
  return `/repos/${conf.repo}${path}`;
};

function parse(body) {
  const t = (body ?? "").trim();
  if (!t.startsWith(MARK)) return { me: true, text: t };
  const rest = t.slice(MARK.length).trim(), icon = Object.keys(STATES).find((i) => rest.startsWith(i));
  return { state: icon ? STATES[icon] : "old", text: icon ? rest.slice(icon.length).trim() : rest };
}
const json = (body) => { try { return JSON.parse(body.trim().slice(MARK.length)); } catch { return {}; } };
/** The computers a task is for: [ALL], or the names among its labels. */
const machinesOf = (issue) => { const names = (issue.labels ?? []).map((l) => l.name), known = names.filter((n) => machines.some((m) => m.name === n)); return names.includes(ALL) ? [ALL] : known.length ? known : names; };
const several = (issue) => { const to = machinesOf(issue); return to.length > 1 || to[0] === ALL; };
const online = (name) => { const m = machines.find((x) => x.name === name); return m ? Date.now() - m.at < ONLINE : undefined; };
/** The latest thing said in an issue. Issues without comments are still waiting. */
function lastOf(issue) {
  const c = (thread.n === issue.number && thread.list?.at(-1)) || feed.find((c) => c.target?.issue?.number === issue.number);
  if (c) {
    const last = { ...parse(c.body), id: c.id, at: Date.parse(c.created_at) }, s = last.me || !several(issue) ? [] : Object.values(answers(issue));
    if (s.length) last.state = s.includes("ask") ? "ask" : s.some((x) => x === "wait" || x === "progress") ? "progress" : s.includes("failed") ? "failed" : "done";
    return last;
  }
  return issue.comments ? { state: "old", text: "", id: 0, at: Date.parse(issue.updated_at) } : { me: true, text: issue.body ?? "", id: 0, at: Date.parse(issue.created_at) };
}
/** A task for several computers: how far each of them is since the user last said something. Their replies start with 【name】. */
function answers(issue) {
  const said = (thread.n === issue.number && thread.list) || feed.filter((c) => c.target?.issue?.number === issue.number).reverse(), to = machinesOf(issue), ours = (name) => to[0] === ALL || to.includes(name), out = {};
  for (const c of said) {
    const m = parse(c.body), who = !m.me && m.text.match(/^【(.+?)】/)?.[1];
    if (m.me) for (const k in out) delete out[k]; else if (who && ours(who)) out[who] = m.state;
  }
  if (said.length && Date.now() - Date.parse(said.at(-1).created_at) < 3 * 3600e3) for (const m of machines) if (ours(m.name) && online(m.name)) out[m.name] ??= "wait"; // later on it is not coming any more
  return out;
}
/** Which computer wrote a reply: the 【name】 in front of it, otherwise the label of the task. Returns [name, text without the name]. */
function signed(issue, text) {
  const m = text.match(/^【(.+?)】\s*/), names = (issue.labels ?? []).map((l) => l.name);
  if (m && (names.includes(ALL) || names.includes(m[1]) || machines.some((x) => x.name === m[1]))) return [m[1], text.slice(m[0].length)];
  return [machinesOf(issue).join(" / ") || "电脑", text]; // several labels and no name in front: it was one of these
}
const stateOf = (last) => (last.me ? "wait" : last.state);
const isClosed = (issue) => ["closed", "rejected"].includes(issue?.state);

async function load() {
  if (!conf) return;
  if (loading) return void (again = true); // e.g. a task was opened during a refresh: once more, right after it
  loading = true; again = false;
  const now = Date.now(), n = thread.n, before = changes;
  try {
    const jobs = [api("GET", repo("/issues?state=open&sort=updated&direction=desc&per_page=50")), api("GET", repo("/issues/comments?sort=created&direction=desc&per_page=100"))];
    if (n) jobs.push(api("GET", repo(`/issues/${n}/comments?per_page=100&order=desc`)), issues.find((i) => i.number === n) ? null : api("GET", repo(`/issues/${n}`)));
    const [list, comments, own, issue] = await Promise.all(jobs);
    if (before === changes) {
      issues = list.filter((i) => !i.labels?.some((l) => l.name === BOARD)); feed = comments; loaded = true;
      if (n && thread.n === n) { const latest = issues.find((i) => i.number === n) ?? issue; again ||= !latest; thread.issue = latest ?? thread.issue; thread.list = own.reverse(); } // not among the open ones any more: ask for it by its number
    } else again = true; // something was sent meanwhile, so this answer is older than what is on the screen
    error = "";
    if (now - asked > 60e3) { render(); asked = now; await loadBoard(); }
  } catch (e) { error = e.message; again = false; }
  loading = false;
  render();
  again ? load() : plan();
}
async function loadBoard() {
  boardNo ??= (await api("GET", repo(`/issues?state=all&labels=${BOARD}`)))[0]?.number;
  if (!boardNo) return;
  const all = await api("GET", repo(`/issues/${boardNo}/comments?per_page=100`));
  machines = all.map((c) => ({ ...json(c.body), at: Date.parse(c.updated_at) })).filter((m) => m.machine).map((m) => ({ name: m.machine, at: m.at, version: m.version }));
  vapid = all.map((c) => json(c.body).vapid).find(Boolean);
  const mine = store.get("push");
  if (mine && !all.some((c) => json(c.body).push?.endpoint === mine)) store.del("push"); // removed on the other side
}
/** Every 10 s while an answer is expected, otherwise every 30 s; not at all in the background. */
function plan() {
  clearTimeout(timer);
  if (document.hidden || !conf) return;
  const now = thread.issue && !isClosed(thread.issue) && ["wait", "progress"].includes(stateOf(lastOf(thread.issue)));
  timer = setTimeout(load, now || Date.now() - sentAt < 600e3 ? 10e3 : 30e3);
}

/** Sends once. If the connection breaks it first looks whether the message arrived, so a task never runs twice. */
async function post(make, find) {
  const since = Date.now() - 60e3;
  for (let k = 0; ; k++) {
    try { return await make(); }
    catch (e) {
      if (!e.offline || k === 2) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      const there = await find(since).catch(() => undefined);
      if (there) return there;
    }
  }
}
async function send() {
  const box = $("textarea"), text = box.value.trim(), n = thread.n;
  if (!text || busy) return;
  if (text.startsWith(MARK)) return fail("消息不能以 [pi] 开头，这是电脑回复的标记");
  busy = true; unclosed = ""; $(".send").disabled = true;
  let next = n;
  try {
    if (n) {
      const known = Math.max(0, ...(thread.list ?? []).map((c) => c.id));
      added(n, await post(() => api("POST", repo(`/issues/${n}/comments`), { body: text }), async () => (await api("GET", repo(`/issues/${n}/comments?per_page=20&order=desc`))).find((c) => c.id > known && c.body.trim() === text)));
    } else {
      const [first, ...rest] = text.split("\n"), title = first.slice(0, 180), body = (first.length > 180 ? first + "\n" : "") + rest.join("\n").trim(), [owner, name] = conf.repo.split("/");
      const to = target(), issue = await post(() => api("POST", `/repos/${owner}/issues`, { repo: name, title, body, ...(to.length && { labels: to.join(",") }) }), async (since) => (await api("GET", repo("/issues?state=all&sort=created&direction=desc&per_page=10"))).find((i) => i.title === title && Date.parse(i.created_at) > since));
      if (!issue.labels?.length) issue.labels = to.map((name) => ({ name })); // Gitee leaves them out of its answer
      issues.unshift(issue); changes++; next = issue.number;
    }
  } catch (e) {
    busy = false; error = `没发出去：${e.message}`; // the text stays in the box
    render(); return plan();
  }
  busy = false; sentAt = Date.now(); error = ""; if (!n) toAll = false; // chosen for one task only, so the next one does not run everywhere by accident
  delete drafts[n ?? ""]; store.set("drafts", drafts); box.value = ""; grow(box);
  if (next === n) { render(true); load(); } else { location.hash = `#/${next}`; route(); }
}
/** Shows a message that was just sent without waiting for the next refresh. */
function added(n, c) {
  if (thread.n === n && !thread.list?.some((x) => x.id === c.id)) thread.list?.push(c);
  feed.unshift({ ...c, target: { issue: { number: n } } }); changes++;
}
async function stop() {
  const n = thread.n;
  if (busy) return;
  busy = true; unclosed = "";
  try { added(n, await api("POST", repo(`/issues/${n}/comments`), { body: "停" })); sentAt = Date.now(); }
  catch (e) { error = `没发出去：${e.message}`; }
  busy = false; render(true); plan();
}
const fail = (text) => { error = text; unclosed = ""; render(); };
/** Closes tasks one after the other, without asking. Those that fail stay in the list, and ticked. */
async function close(list) {
  if (busy || !list.length) return;
  busy = true; unclosed = ""; render();
  const [owner, name] = conf.repo.split("/"), left = []; let why;
  const shut = (i) => api("PATCH", `/repos/${owner}/issues/${i.number}`, { repo: name, state: "closed" }); // with the repository in the path Gitee answers 404
  for (const i of list) {
    if (why?.offline) { left.push(i); continue; } // the others would only run into the same timeout
    try {
      await shut(i).catch((e) => { if (!e.offline) throw e; return shut(i); }); // closing twice does no harm
      issues = issues.filter((x) => x.number !== i.number); changes++;
      if (thread.n === i.number) { location.hash = ""; route(); } else render();
    } catch (e) { why = e; left.push(i); }
  }
  busy = false;
  if (left.length) unclosed = `没关掉${list.length > 1 ? ` ${left.length} 个` : ""}：${left.slice(0, 5).map((i) => `“${i.title.slice(0, 20)}”`).join("、")}${left.length > 5 ? " 等" : ""}（${why.message}）`;
  if (picked) picked = left.length ? new Set(left.map((i) => i.number)) : undefined;
  render(); load();
}
/** Starts choosing in the list, or ends it. */
const pick = (on) => { picked = on ? new Set() : undefined; unclosed = ""; render(); };
/** Every box ticked is the same as ALL. With a single computer there is nothing to tell apart. */
const every = (names) => machines.length > 1 && names.length === machines.length;
/** The labels of a new task: the computers ticked last, otherwise the first one that is awake; [ALL] for every computer. */
function target() {
  const names = machines.map((m) => m.name), last = [store.get("target") ?? []].flat(), ticked = names.filter((n) => last.includes(n)); // older versions kept a single name
  return toAll || every(ticked) ? [ALL] : ticked.length ? ticked : [names.find(online) ?? names[0]].filter(Boolean);
}
/** Ticks a computer or takes the tick away. ALL counts as no ticks, and is not remembered. */
function tick(name) {
  const old = target().filter((n) => n !== ALL), now = old.includes(name) ? old.filter((n) => n !== name) : [...old, name];
  toAll = every(now);
  if (!toAll) store.set("target", now);
  render();
}

// ───────────── text ─────────────
const when = (t) => {
  const d = Date.now() - t, a = new Date(t), b = new Date(), two = (x) => String(x).padStart(2, "0"), clock = `${two(a.getHours())}:${two(a.getMinutes())}`;
  if (d < 60e3) return "刚刚"; if (d < 3600e3) return `${Math.floor(d / 60e3)} 分钟前`;
  if (a.toDateString() === b.toDateString()) return clock;
  return `${a.getFullYear() === b.getFullYear() ? "" : a.getFullYear() + "年"}${a.getMonth() + 1}月${a.getDate()}日 ${clock}`;
};
const plain = (t) => t.replace(/```\w*/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`#>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 90);
/** `code`, **bold**, [text](link) and bare links. */
function inline(text) {
  const out = [], re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"'，。；、）】]+/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    out.push(text.slice(at, m.index)); at = m.index + m[0].length;
    if (m[1]) out.push(h("code", null, m[1])); else if (m[2]) out.push(h("b", null, m[2]));
    else out.push(h("a", { href: m[4] ?? m[0], target: "_blank", rel: "noopener noreferrer" }, m[3] ?? m[0]));
  }
  return [...out, text.slice(at)];
}
const LIST = /^(\s*)([-*•]|\d+[.)、])\s+(.*)$/;
const TABLE = /^\s*(\|.*\||\+[-=+]+\+)\s*$/; // also the kind drawn with +---+
/** The part of Markdown that agents actually use: code blocks, headings, lists, tables, quotes, paragraphs. */
function markdown(text) {
  const out = [], lines = text.split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { const code = []; while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]); i++; out.push(h("pre", null, h("code", null, code.join("\n")))); }
    else if (!line.trim()) i++;
    else if (/^#{1,6}\s/.test(line)) { out.push(h("h3", null, inline(line.replace(/^#+\s*/, "")))); i++; }
    else if (TABLE.test(line)) {
      const rows = []; for (; i < lines.length && TABLE.test(lines[i]); i++) if (!/^[\s|:+=-]+$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split("|"));
      out.push(h("div.scroll", null, h("table", null, rows.map((r, k) => h("tr", null, r.map((c) => h(k ? "td" : "th", null, inline(c.trim()))))))));
    } else if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { out.push(h("hr")); i++; }
    else if (/^\s*>/.test(line)) { const q = []; for (; /^\s*>/.test(lines[i] ?? ""); i++) q.push(lines[i].replace(/^\s*>\s?/, "")); out.push(h("blockquote", null, markdown(q.join("\n")))); }
    else if (LIST.test(line)) { // markers and nesting stay as they were written
      const items = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(LIST);
        if (m) items.push({ indent: m[1].replace(/\t/g, "    ").length, mark: /\d/.test(m[2]) ? m[2] : "•", text: [inline(m[3])] });
        else if (/^\s{2,}[^\s`]/.test(lines[i])) items.at(-1).text.push(h("br"), inline(lines[i].trim()));
        else break;
      }
      const left = Math.min(...items.map((x) => x.indent));
      out.push(h("ul", null, items.map((x) => h("li", { style: `margin-left:${Math.min(x.indent - left, 8) * 7}px` }, h("i", null, x.mark), h("div", null, x.text)))));
    } else {
      const p = []; for (; i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|\||\+[-=+]+\+\s*$|[-*•]\s|\d+[.)、]\s)/.test(lines[i]); i++) p.push(p.length ? h("br") : null, inline(lines[i]));
      if (!p.length) p.push(inline(lines[i++]));
      out.push(h("div", null, p));
    }
  }
  return out;
}

// ───────────── screens ─────────────
function render(toEnd) {
  const app = $("#app"), old = $("main"), box = $("textarea");
  const state = { top: old?.scrollTop ?? 0, end: old ? old.scrollHeight - old.scrollTop - old.clientHeight < 60 : true, typing: box && document.activeElement === box, value: box?.value, at: box?.selectionStart, screen: app.dataset.screen, chips: $(".chips")?.scrollLeft };
  const name = location.hash.slice(2), screen = name || (picked ? "pick" : "list");
  if (state.screen === screen && name !== "set" && conf && getSelection()?.toString() && !toEnd) return; // the user is copying text
  if (!conf) return phone && !standalone && !store.get("inBrowser") ? guide(app) : login(app);
  if (name === "set") return settings(app);
  const same = state.screen === screen, inList = !name && ["list", "pick"].includes(state.screen);
  const parts = name ? chat() : list(), off = parts.at(-1).querySelector("textarea")?.disabled;
  if (same && state.typing && !off) { // keep the keyboard open: replace everything but the text box
    const footer = $("footer"); app.querySelectorAll(":scope > :not(footer)").forEach((e) => e.remove()); footer.before(...parts.slice(0, -1).filter(Boolean));
    const chips = $(".chips"), fresh = parts.at(-1).querySelector(".chips"); if (chips && fresh) chips.replaceWith(fresh);
    $(".send").disabled = busy || !box.value.trim(); box.placeholder = parts.at(-1).querySelector("textarea").placeholder;
  } else app.replaceChildren(...parts.filter(Boolean));
  app.dataset.screen = screen;
  const main = $("main"), area = $("textarea");
  if (area && area !== box) { area.value = off ? "" : same && box && !box.disabled && !toEnd ? state.value : drafts[name] ?? ""; grow(area); }
  if ($(".chips") && state.chips) $(".chips").scrollLeft = state.chips;
  main.scrollTop = name && (toEnd || !same || state.end) ? main.scrollHeight : same || inList ? state.top : 0;
}
function list() {
  const tip = !picked && !store.get("push") && !store.get("noPush") && vapid && canPush() && h("div.tip", null, h("span", null, "做完了通知你？"), h("button.stop", { onclick: () => { store.set("noPush", 1); render(); }, style: "color:var(--dim)" }, "不用"), h("button.chip", { onclick: enablePush, ariaPressed: "true" }, "开启提醒"));
  const rows = issues.map((i) => {
    const last = lastOf(i), state = stateOf(last), who = machinesOf(i).join("、"), fresh = !last.me && last.state !== "progress" && last.id > (read[i.number] ?? store.get("start", 0));
    const flip = () => { picked.delete(i.number) || picked.add(i.number); render(); };
    return h("button.row" + (fresh ? ".new" : ""), picked ? { onclick: flip, disabled: busy, ariaPressed: String(picked.has(i.number)) } : { onclick: () => (location.hash = `#/${i.number}`) }, picked && h("i.check", null, svg(ICONS.check)), h(`i.dot.${state}`), h("div.body", null,
      h("div.top", null, h("b", null, i.title), h("time", null, when(last.at))),
      h("div.last", null, [who, last.me ? LABELS.wait : (last.state === "done" || last.state === "old" ? "" : LABELS[last.state] + "　") + plain(last.text)].filter(Boolean).join(" · "))));
  });
  const main = h("main", null, tip, rows.length ? h("div.list", null, rows) : h("p.empty", null, loaded ? "还没有任务。\n在下面写一句话，发给电脑上的 pi。" : "正在读取…"));
  if (picked) {
    const chosen = issues.filter((i) => picked.has(i.number));
    return [
      h("header", null, h("h1", null, chosen.length ? `已选 ${chosen.length} 个` : "选择任务"), h("button.act", { onclick: () => pick(false), disabled: busy }, "取消")),
      bar(), main,
      h("footer", null, h("button.big.red", { onclick: () => close(chosen), disabled: busy || !chosen.length }, busy ? "正在关闭…" : chosen.length ? `关闭 ${chosen.length} 个` : "关闭")),
    ];
  }
  const to = target(), all = to[0] === ALL, away = machines.filter((m) => (all || to.includes(m.name)) && !online(m.name)).length;
  return [
    h("header", null, h("h1", null, "Pi Inbox"), rows.length > 0 && h("button.act", { onclick: () => pick(true), disabled: busy }, "选择"), h("button.icon", { onclick: () => (location.hash = "#/set"), ariaLabel: "设置" }, svg(ICONS.gear))),
    bar(), main,
    footer("新任务，第一行是标题", h("div.chips", { role: "group", ariaLabel: "发给哪些电脑" }, machines.map((m) => h("button.chip", { ariaPressed: String(to.includes(m.name)), onclick: () => tick(m.name) }, h("i" + (online(m.name) ? ".on" : "")), m.name)), machines.length > 0 && h("button.chip", { ariaPressed: String(all), onclick: () => { toAll = !all; render(); } }, ALL), away > 0 && h("span.live", null, `${away} 台不在线，开机后会执行`))),
  ];
}
const bar = () => (unclosed || error) && h("div.bar", { role: "status" }, unclosed || error);
function chat() {
  const i = thread.issue, closed = isClosed(i), last = i && lastOf(i), state = closed ? "closed" : last && stateOf(last), who = i ? machinesOf(i) : [], running = state === "wait" || state === "progress";
  const items = [];
  if (i && thread.list) {
    let day = 0;
    const show = (body, at, first) => { const m = parse(body), [from, text] = m.me ? [] : signed(i, m.text), t = Date.parse(at); if (t - day > 1800e3) items.push(h("div.when", null, when(t))); day = t; if (m.text || first) items.push(h(`div.msg.${m.me ? "me" : m.state}`, null, m.me ? inline(m.text) : [h("div.from", null, from), markdown(text)])); };
    show([i.title, i.body].filter(Boolean).join("\n"), i.created_at, true);
    for (const c of thread.list) show(c.body, c.created_at);
    if (running) items.push(h("div.live", null, h(`i.dot.${state}`), waiting(who, state, last, i), h("button.stop", { onclick: stop }, "停止")));
    if (last.id > (read[i.number] ?? 0)) { read[i.number] = last.id; store.set("read", read); }
  }
  return [
    h("header", null, h("button.icon", { onclick: () => (location.hash = ""), ariaLabel: "返回" }, svg(ICONS.back)), h("div.names", null, h("b", null, i?.title ?? ""), h("span", null, [who.join("、"), state && LABELS[state]].filter(Boolean).join(" · "))), i && !closed && h("button.act.red", { onclick: () => close([i]), disabled: busy }, "关闭")),
    bar(),
    h("main", null, items.length ? items : h("p.empty", null, "正在读取…")),
    footer(closed ? "已关闭，不能再回复" : state === "ask" ? "回答它的问题" : running ? "补充说明" : "接着说", null, closed),
  ];
}
function waiting(who, state, last, issue) {
  if (state === "wait" && who.length && who.every((name) => online(name) === false)) return `${who.join("、")}不在线，开机后会执行`;
  if (several(issue)) return state === "wait" ? "等各台电脑接收" : `${Object.entries(answers(issue)).filter(([, s]) => s === "wait" || s === "progress").map(([name]) => name).join("、")}还没做完`;
  if (state === "progress") return `${who[0] ?? "电脑"}正在处理`;
  const other = who.length && issues.find((x) => x.number !== thread.n && (several(x) ? answers(x)[who[0]] : machinesOf(x)[0] === who[0] && !lastOf(x).me && lastOf(x).state) === "progress" && Date.now() - lastOf(x).at < 3 * 3600e3);
  return other ? `排队中，${who[0]}正在做“${other.title.slice(0, 12)}”` : Date.now() - last.at > 120e3 ? "还没人接，电脑可能没开或正在忙" : "等电脑接收";
}
function footer(hint, above, off = false) {
  const area = h("textarea", { rows: 1, disabled: off, placeholder: hint, ariaLabel: hint, enterKeyHint: "enter", oninput: () => { grow(area); drafts[location.hash.slice(2)] = area.value; store.set("drafts", drafts); $(".send").disabled = busy || !area.value.trim(); }, onkeydown: (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); } });
  const button = h("button.send", { onclick: send, disabled: off || busy || !drafts[location.hash.slice(2)]?.trim(), ariaLabel: "发送", onpointerdown: (e) => e.preventDefault() }, svg(ICONS.up)); // keeps the keyboard open
  return h("footer", null, above, h("div.write", null, area, button));
}
const grow = (a) => { a.style.height = "auto"; a.style.height = Math.min(a.scrollHeight + 2, 160) + "px"; };

function guide(app) {
  app.dataset.screen = "guide";
  app.replaceChildren(h("main", null, h("div.page", null, h("h2", null, "先添加到主屏幕"), h("p", null, "添加后像 App 一样打开，电脑做完任务还能通知你。"),
    h("ol", null, h("li", null, h("span", null, "点 Safari 底部的“分享”按钮，或先点“…”再点“分享”")), h("li", null, h("span", null, "往下找到“添加到主屏幕”，点“添加”")), h("li", null, h("span", null, "回到主屏幕，打开 Pi Inbox"))),
    h("small", null, "如果是在微信等 App 里打开的，请先换到 Safari。"),
    h("button.big.plain", { onclick: () => { store.set("inBrowser", 1); render(); } }, "不添加，直接在浏览器里用"))));
}
function login(app, change) {
  if (app.dataset.screen === "login" && !change) return;
  app.dataset.screen = "login";
  const token = h("input", { type: "password", placeholder: "粘贴令牌", autocomplete: "off", autocapitalize: "off", spellcheck: false, id: "token" }), err = h("p.err", { role: "alert" }), name = h("input", { placeholder: "用户名/仓库名", value: conf?.repo ?? "", autocapitalize: "off", spellcheck: false, id: "repo" });
  const more = h("div", { hidden: true }, h("label", { htmlFor: "repo" }, "仓库"), name);
  const go = h("button.big", { onclick: async () => {
    const t = token.value.trim(); if (!t) return void (err.textContent = "先粘贴令牌");
    go.disabled = true; go.textContent = "正在连接…"; err.textContent = "";
    try {
      let r = name.value.trim();
      if (r && !/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(r)) { more.hidden = false; throw new Error("仓库要写成 用户名/仓库名"); }
      if (!r) r = `${(await api("GET", "/user", undefined, t)).login}/${REPO}`;
      const info = await api("GET", `/repos/${r}`, undefined, t).catch((e) => { if (e.status !== 404) throw e; more.hidden = false; name.value = r; throw new Error(`没有找到仓库 ${r}，请改成你的任务仓库`); });
      if (info.private === false) throw new Error(`${r} 是公开仓库，任何人都能看到任务，请换成私有仓库`);
      if (conf?.repo !== r) { issues = []; feed = []; machines = []; boardNo = undefined; loaded = false; }
      conf = { repo: r, token: t }; store.set("conf", conf); asked = 0; error = "";
      if (!store.get("start")) store.set("start", Math.max(0, ...(await api("GET", repo("/issues/comments?sort=created&direction=desc&per_page=1"))).map((c) => c.id))); // what is there now counts as read
      location.hash = ""; render(); load();
    } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "开始使用"; }
  } }, "开始使用");
  app.replaceChildren(h("main", null, h("div.page", null, h("h2", null, change ? "更换令牌" : "连接 Gitee"), h("p", null, "任务通过你的 Gitee 私有仓库转给电脑，需要一个令牌。"),
    h("ol", null, h("li", null, h("span", null, "点下面的按钮去 Gitee 生成令牌，勾选 user_info、projects、issues、notes")), h("li", null, h("span", null, "复制令牌，回到这里粘贴"))),
    h("a.big.plain", { href: "https://gitee.com/profile/personal_access_tokens/new", target: "_blank", rel: "noopener noreferrer" }, "去 Gitee 生成令牌"),
    h("label", { htmlFor: "token" }, "令牌"), token, more, err, go, change && h("button.big.plain", { onclick: () => settings(app) }, "取消"), h("small", null, "令牌只保存在这台手机上，只发给 gitee.com。拿到它的人可以让你的电脑执行命令，请不要给别人。"))));
}
function settings(app) {
  app.dataset.screen = "set";
  const on = store.get("push");
  app.replaceChildren(h("header", null, h("button.icon", { onclick: () => (location.hash = ""), ariaLabel: "返回" }, svg(ICONS.back)), h("div.names", null, h("b", null, "设置"))), ...(error ? [h("div.bar", { role: "status" }, error)] : []),
    h("main", null, h("div.page", { style: "padding-top:12px" },
      h("label", null, "电脑"), h("div.list", { style: "margin-bottom:18px" }, machines.length ? machines.map((m) => h("div.row", null, h("i.dot" + (online(m.name) ? ".done" : "")), h("div.body", null, h("b", null, m.name), h("div.last", null, online(m.name) ? "在线" : `最后在线：${when(m.at)}`)))) : h("div.row", null, h("div.body", null, "还没有电脑接入"))),
      h("label", null, "提醒"), canPush() ? h("button.big.plain" + (on ? ".red" : ""), { onclick: on ? disablePush : enablePush }, on ? "关闭提醒" : "开启提醒") : h("small", null, phone && !standalone ? "添加到主屏幕后才能开启。" : "这个浏览器不支持。"),
      h("label", null, `仓库：${conf.repo}`), h("button.big.plain", { onclick: () => login(app, true) }, "更换令牌"),
      h("button.big.red", { onclick: async () => { if (!confirm("退出后需要重新粘贴令牌。")) return; await disablePush(true); localStorage.clear(); location.hash = ""; location.reload(); } }, "退出"))));
}

// ───────────── notifications ─────────────
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && (!phone || standalone);
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function enablePush() {
  try {
    if ((await Notification.requestPermission()) !== "granted") throw new Error("没有得到允许。请到 iPhone 的 设置 → 通知 → Pi Inbox 里打开");
    if (!vapid) { await loadBoard(); if (!vapid) throw new Error("电脑端还没有启动推送服务"); }
    const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    const sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(vapid) })).toJSON();
    await api("POST", repo(`/issues/${boardNo}/comments`), { body: `${MARK} ${JSON.stringify({ push: { endpoint: sub.endpoint, keys: sub.keys } })}` });
    store.set("push", sub.endpoint); error = "";
  } catch (e) { error = `提醒没有开启：${e.message}`; }
  render();
}
async function disablePush(quiet) {
  try {
    const mine = store.get("push"), reg = await navigator.serviceWorker?.getRegistration(), sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
    if (mine && boardNo) for (const c of await api("GET", repo(`/issues/${boardNo}/comments?per_page=100`))) if (json(c.body).push?.endpoint === mine) await api("DELETE", repo(`/issues/comments/${c.id}`));
    store.del("push"); store.set("noPush", 1);
  } catch (e) { error = e.message; }
  if (quiet !== true) render();
}

// ───────────── start ─────────────
function route() {
  if (location.hash.length > 2 && !/^#\/[A-Za-z0-9]+$/.test(location.hash)) history.replaceState(null, "", location.pathname); // a link may only name a task, never a path
  const n = location.hash.slice(2), next = n && n !== "set" ? n : undefined, moved = next !== thread.n;
  if (n) picked = undefined;
  if (moved) { unclosed = ""; const issue = issues.find((i) => i.number === next); thread = { n: next, issue, list: issue && !issue.comments ? [] : undefined }; }
  render();
  if (moved && next) load();
}
/** iOS does not shrink the page when the keyboard opens, so the height follows the visible part. */
function fit() {
  const v = window.visualViewport; if (!v) return;
  const open = innerHeight - v.height > 120, main = $("main"), end = main && main.scrollHeight - main.scrollTop - main.clientHeight < 60;
  document.documentElement.style.setProperty("--h", `${v.height}px`);
  open ? document.documentElement.style.setProperty("--safe", "0px") : document.documentElement.style.removeProperty("--safe");
  $("#app").style.transform = v.offsetTop ? `translateY(${v.offsetTop}px)` : "";
  if (end && thread.n) main.scrollTop = main.scrollHeight;
}
visualViewport?.addEventListener("resize", fit); visualViewport?.addEventListener("scroll", fit);
addEventListener("hashchange", route);
/** The app is open, so its notifications have done their job. */
function tidy() {
  navigator.clearAppBadge?.().catch(() => {});
  navigator.serviceWorker?.getRegistration().then((r) => r?.getNotifications?.()).then((l) => l?.forEach((x) => x.close())).catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (document.hidden) return clearTimeout(timer); tidy(); load(); });
addEventListener("online", load);
navigator.serviceWorker?.register("sw.js").catch(() => {});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data.open) location.hash = `#/${e.data.open}`; load(); });
tidy(); fit(); route(); if (!loading) load();
