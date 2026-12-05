const express = require("express");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const cookieParser = require("cookie-parser");
const multer = require("multer");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = ROOT; // index.html, styles.css, app.js live next to server.js

// ---------- Google Apps Script config (set SHEET_URL in Render env vars) ----------
const SHEET_URL = process.env.SHEET_URL || "";
const SHEET_SECRET = process.env.SHEET_SECRET || "refind-secret-123";

// ---------- Google Sheets Storage Layer ----------
let store = { users: [], sessions: [], items: [], claims: [], messages: [], notifications: [] };
let lastSync = 0;
let syncPromise = null;

function normalizeRow(table, r) {
  const out = { ...r };
  if (table === "sessions") out.expires_at = Number(out.expires_at || 0);
  if (table === "messages" || table === "notifications") out.seen = Number(out.seen || 0);
  return out;
}

async function sheetCall(payload) {
  if (!SHEET_URL) throw new Error("SHEET_URL is not set. Add it in Render → Environment.");
  const r = await fetch(SHEET_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ secret: SHEET_SECRET, ...payload }),
    redirect: "follow"
  });
  const text = await r.text();
  let d;
  try { d = JSON.parse(text); }
  catch { throw new Error("Google Sheet returned HTML instead of JSON. Redeploy Apps Script with 'Who has access: Anyone'."); }
  if (!d.ok) throw new Error(d.error || "Google Sheet request failed.");
  return d;
}

async function sheetGet(params) {
  if (!SHEET_URL) throw new Error("SHEET_URL is not set. Add it in Render → Environment.");
  const url = new URL(SHEET_URL);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url.toString(), { method: "GET", redirect: "follow" });
  const text = await r.text();
  let d;
  try { d = JSON.parse(text); }
  catch { throw new Error("Google Apps Script returned HTML instead of JSON."); }
  if (!d.ok) throw new Error(d.error || "Google Sheet GET failed.");
  return d;
}

async function sync(force = false) {
  if (!force && Date.now() - lastSync < 5000) return;
  if (!syncPromise) {
    syncPromise = (async () => {
      const d = await sheetCall({ action: "getAll" });
      for (const table of Object.keys(store)) {
        store[table] = (d.data[table] || []).map(r => normalizeRow(table, r));
      }
      lastSync = Date.now();
    })().finally(() => { syncPromise = null; });
  }
  return syncPromise;
}

function rowMatches(obj, where, whereNot) {
  const s = v => (v === null || v === undefined ? "" : String(v));
  if (where) for (const k in where) if (s(obj[k]) !== s(where[k])) return false;
  if (whereNot) for (const k in whereNot) if (s(obj[k]) === s(whereNot[k])) return false;
  return true;
}

async function insertRow(table, row) {
  await sheetCall({ action: "insert", sheet: table, row });
  store[table].push(normalizeRow(table, row));
}

async function updateRows(table, where, changes, whereNot) {
  await sheetCall({ action: "update", sheet: table, where, whereNot, changes });
  store[table] = store[table].map(r =>
    rowMatches(r, where, whereNot) ? normalizeRow(table, { ...r, ...changes }) : r
  );
}

async function deleteRows(table, where) {
  await sheetCall({ action: "delete", sheet: table, where });
  store[table] = store[table].filter(r => !rowMatches(r, where));
}

// ---------- Express Setup ----------
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use(express.static(PUBLIC_DIR));

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const ACCENTS = ["#1e3a8a","#244b99","#3161b8","#0f9d6e","#b45309","#7c3aed","#be185d"];

// keep local cache fresh on every API request
app.use("/api", wrap(async (_req, _res, next) => {
  await sync();
  next();
}));

// ---------- Helpers ----------
function getUser(req) {
  const t = req.cookies.refind_sid;
  if (!t) return null;
  const sess = store.sessions.find(s => s.token === t && s.expires_at > Date.now());
  if (!sess) return null;
  return store.users.find(u => u.id === sess.user_id) || null;
}
function requireUser(req, res, next) {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "Please log in." });
  req.user = u;
  next();
}
function attachOwner(it) {
  const u = store.users.find(x => x.id === it.user_id) || {};
  return { ...it, owner_name: u.name || "", owner_accent: u.accent || "#1e3a8a", owner_role: u.role || "", owner_dept: u.department || "" };
}
async function notify(userId, kind, title, body, href) {
  await insertRow("notifications", { id: uid(), user_id: userId, kind, title, body, href: href || "", seen: 0, created_at: now() });
}
function keywords(text) {
  return [...new Set(String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length > 2))];
}
function scoreMatch(lost, found) {
  let s = 0, reasons = [];
  if (lost.category === found.category) { s += 30; reasons.push("same category"); }
  if (lost.color && found.color && lost.color === found.color) { s += 15; reasons.push("same colour"); }
  if (lost.brand && found.brand && lost.brand.toLowerCase() === found.brand.toLowerCase()) { s += 15; reasons.push("same brand"); }
  if (lost.location === found.location) { s += 15; reasons.push("same location"); }
  const days = Math.abs(new Date(lost.occurred_on) - new Date(found.occurred_on)) / 86400000;
  if (days <= 1) { s += 10; reasons.push("same day"); } else if (days <= 4) { s += 6; reasons.push("within days"); }
  const a = new Set(keywords(lost.title + " " + lost.description)), b = new Set(keywords(found.title + " " + found.description));
  const shared = [...a].filter(w => b.has(w));
  if (shared.length) {
    s += Math.min(15, Math.round(shared.length / Math.max(1, new Set([...a, ...b]).size) * 30));
    reasons.push("shared keywords: " + shared.slice(0, 3).join(", "));
  }
  return { score: Math.min(100, s), explanation: reasons.length ? `AI Match: ${reasons.join(" • ")}` : "Low similarity" };
}

// images are held in memory, then pushed to Google Drive
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_r, f, cb) => cb(null, ["image/jpeg","image/png","image/webp"].includes(f.mimetype))
});

// ---------- Auth Routes ----------
app.get("/api/me", (req, res) => {
  const u = getUser(req);
  res.json({ user: u ? { id: u.id, name: u.name, email: u.email, role: u.role, accent: u.accent } : null });
});

app.post("/api/signup", wrap(async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").toLowerCase().trim();
  const password = String(req.body?.password || "");
  const role = ["student","teacher","staff"].includes(req.body?.role) ? req.body.role : "student";

  if (name.length < 2) return res.status(400).json({ error: "Enter your full name." });
  if (!email.includes("@")) return res.status(400).json({ error: "Enter a valid email." });
  if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });
  if (store.users.some(u => u.email === email)) return res.status(400).json({ error: "Email already registered." });

  const id = uid();
  await insertRow("users", {
    id, name, email, password: bcrypt.hashSync(password, 10), role,
    department: String(req.body?.department || ""), phone: "", bio: "",
    accent: ACCENTS[Math.floor(Math.random() * ACCENTS.length)], created_at: now()
  });

  const token = uid();
  await insertRow("sessions", { token, user_id: id, expires_at: Date.now() + 7 * 24 * 3600 * 1000 });
  res.cookie("refind_sid", token, { httpOnly: true, sameSite: "lax" });
  res.json({ ok: true });
}));

app.post("/api/login", wrap(async (req, res) => {
  const email = String(req.body?.email || "").toLowerCase().trim();
  const password = String(req.body?.password || "");
  const u = store.users.find(x => x.email === email);
  if (!u || !bcrypt.compareSync(password, u.password)) return res.status(400).json({ error: "Wrong email or password." });

  const token = uid();
  await insertRow("sessions", { token, user_id: u.id, expires_at: Date.now() + 7 * 24 * 3600 * 1000 });
  res.cookie("refind_sid", token, { httpOnly: true, sameSite: "lax" });
  res.json({ ok: true });
}));

app.post("/api/logout", wrap(async (req, res) => {
  if (req.cookies.refind_sid) await deleteRows("sessions", { token: req.cookies.refind_sid });
  res.clearCookie("refind_sid");
  res.json({ ok: true });
}));

// ---------- Upload (image goes to Google Drive, URL stored in sheet) ----------
app.post("/api/upload", requireUser, (req, res) => {
  upload.single("file")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message || "Upload failed." });
    if (!req.file) return res.status(400).json({ error: "Choose an image." });

    sheetCall({
      action: "uploadFile",
      data: req.file.buffer.toString("base64"),
      mimeType: req.file.mimetype,
      name: "img-" + uid()
    })
      .then(d => {
        const base = process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get("host")}`;
        res.json({ url: `${base}/api/image/${encodeURIComponent(d.fileId)}` });
      })
      .catch(e => res.status(500).json({ error: e.message || "Upload failed." }));
  });
});

// ---------- Image proxy (streams the Drive image through our server) ----------
app.get("/api/image/:id", wrap(async (req, res) => {
  const d = await sheetGet({ action: "getFile", id: req.params.id });
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  const mime = allowed.includes(d.mimeType) ? d.mimeType : "image/jpeg";
  const img = Buffer.from(d.data || "", "base64");
  if (!img.length) return res.status(404).send("Image not found");
  res.set("Cache-Control", "public, max-age=86400");
  res.type(mime).send(img);
}));

// ---------- Items Routes ----------
app.get("/api/items", (req, res) => {
  const { q, type, category, location, status } = req.query;
  const ql = String(q || "").toLowerCase();
  const out = store.items
    .filter(i => {
      if ((type === "lost" || type === "found") && i.type !== type) return false;
      if (category && i.category !== category) return false;
      if (location && i.location !== location) return false;
      if (status && i.status !== status) return false;
      if (ql && ![i.title, i.description, i.brand, i.location].some(v => String(v || "").toLowerCase().includes(ql))) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(attachOwner);
  res.json(out);
});

app.get("/api/items/:id", (req, res) => {
  const u = getUser(req);
  const raw = store.items.find(i => i.id === req.params.id);
  if (!raw) return res.status(404).json({ error: "Not found" });
  const it = attachOwner(raw);

  const oppType = it.type === "lost" ? "found" : "lost";
  const suggestions = store.items
    .filter(r => r.type === oppType && r.status !== "returned" && r.user_id !== it.user_id)
    .map(r => ({ ...attachOwner(r), ...scoreMatch(it.type === "lost" ? it : r, it.type === "found" ? it : r) }))
    .filter(r => r.score >= 40)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const claims = u && it.user_id === u.id
    ? store.claims
        .filter(c => c.item_id === it.id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(c => {
          const cl = store.users.find(x => x.id === c.claimant_id) || {};
          return { ...c, claimant_name: cl.name || "", claimant_accent: cl.accent || "#1e3a8a", claimant_role: cl.role || "" };
        })
    : [];

  res.json({ ...it, suggestions, claims });
});

app.post("/api/items", requireUser, wrap(async (req, res) => {
  const type = req.body.type === "found" ? "found" : "lost";
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const category = String(req.body.category || "").trim();
  const location = String(req.body.location || "").trim();
  let image = String(req.body.image || "").trim();

  if (title.length < 3) return res.status(400).json({ error: "Title too short." });
  if (description.length < 10) return res.status(400).json({ error: "Describe the item (min 10 chars)." });
  if (!category || !location) return res.status(400).json({ error: "Category and location required." });
  // accept proxy URLs or full https URLs only
  if (image && !image.startsWith("/api/image/") && !image.startsWith("http")) image = "";

  const item = {
    id: uid(), user_id: req.user.id, type, title, description, category,
    color: String(req.body.color || ""), brand: String(req.body.brand || ""),
    location, campus_area: String(req.body.campusArea || ""),
    occurred_on: String(req.body.occurredOn || new Date().toISOString().slice(0, 10)),
    image, status: "open", created_at: now()
  };
  await insertRow("items", item);

  const oppType = type === "lost" ? "found" : "lost";
  for (const other of store.items.filter(x => x.type === oppType && x.status === "open" && x.user_id !== req.user.id)) {
    const m = scoreMatch(type === "lost" ? item : other, type === "found" ? item : other);
    if (m.score >= 50) {
      await notify(other.user_id, "possible_match", "Potential match detected", `"${item.title}" may match your "${other.title}" (${m.score}%)`, `/item/${item.id}`);
    }
  }
  res.json({ id: item.id });
}));

app.put("/api/items/:id", requireUser, wrap(async (req, res) => {
  const it = store.items.find(i => i.id === req.params.id);
  if (!it) return res.status(404).json({ error: "Not found" });
  if (it.user_id !== req.user.id) return res.status(403).json({ error: "Not your report." });

  await updateRows("items", { id: it.id }, {
    title: String(req.body.title || it.title),
    description: String(req.body.description || it.description),
    category: String(req.body.category || it.category),
    color: req.body.color !== undefined ? String(req.body.color || "") : it.color,
    brand: req.body.brand !== undefined ? String(req.body.brand || "") : it.brand,
    location: String(req.body.location || it.location),
    campus_area: req.body.campusArea !== undefined ? String(req.body.campusArea || "") : it.campus_area,
    occurred_on: String(req.body.occurredOn || it.occurred_on),
    image: req.body.image !== undefined ? String(req.body.image || "") : it.image
  });
  res.json({ ok: true });
}));

app.delete("/api/items/:id", requireUser, wrap(async (req, res) => {
  const it = store.items.find(i => i.id === req.params.id);
  if (!it || it.user_id !== req.user.id) return res.status(403).json({ error: "Not allowed." });
  await deleteRows("items", { id: it.id });
  res.json({ ok: true });
}));

app.post("/api/items/:id/returned", requireUser, wrap(async (req, res) => {
  const it = store.items.find(i => i.id === req.params.id);
  if (!it || it.user_id !== req.user.id) return res.status(403).json({ error: "Not allowed." });
  await updateRows("items", { id: it.id }, { status: "returned" });
  res.json({ ok: true });
}));

app.get("/api/my-items", requireUser, (req, res) => {
  const out = store.items
    .filter(i => i.user_id === req.user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(attachOwner);
  res.json(out);
});

app.get("/api/matches", requireUser, (req, res) => {
  const mine = store.items.filter(i => i.user_id === req.user.id);
  const others = store.items.filter(i => i.user_id !== req.user.id && i.status === "open").map(attachOwner);
  const out = [];
  mine.forEach(m => others.forEach(o => {
    if (m.type === o.type) return;
    const lost = m.type === "lost" ? m : o, found = m.type === "found" ? m : o;
    const s = scoreMatch(lost, found);
    if (s.score >= 40) out.push({ lost, found, score: s.score, explanation: s.explanation });
  }));
  res.json(out.sort((a, b) => b.score - a.score));
});

// ---------- Claims & Chat Routes ----------
app.post("/api/items/:id/claim", requireUser, wrap(async (req, res) => {
  const it = store.items.find(i => i.id === req.params.id);
  if (!it) return res.status(404).json({ error: "Not found" });
  if (it.user_id === req.user.id) return res.status(400).json({ error: "This is your own report." });
  const message = String(req.body.message || "").trim();
  if (message.length < 10) return res.status(400).json({ error: "Describe the item (min 10 chars)." });
  if (store.claims.some(c => c.item_id === it.id && c.claimant_id === req.user.id && c.status === "pending")) {
    return res.status(400).json({ error: "You already have a pending request." });
  }

  const id = uid();
  await insertRow("claims", { id, item_id: it.id, claimant_id: req.user.id, message, proof: String(req.body.proof || ""), status: "pending", created_at: now() });
  await notify(it.user_id, "claim_received", "New verification request", `${req.user.name} responded to "${it.title}".`, "/app/requests");
  res.json({ ok: true, id });
}));

app.get("/api/requests", requireUser, (req, res) => {
  const myItemIds = new Set(store.items.filter(i => i.user_id === req.user.id).map(i => i.id));
  const incoming = store.claims
    .filter(c => myItemIds.has(c.item_id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(c => {
      const it = store.items.find(i => i.id === c.item_id) || {};
      const u = store.users.find(x => x.id === c.claimant_id) || {};
      return { ...c, item_title: it.title || "", claimant_name: u.name || "", claimant_accent: u.accent || "#1e3a8a", claimant_role: u.role || "" };
    });

  const outgoing = store.claims
    .filter(c => c.claimant_id === req.user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(c => {
      const it = store.items.find(i => i.id === c.item_id) || {};
      const u = store.users.find(x => x.id === it.user_id) || {};
      return { ...c, item_title: it.title || "", owner_name: u.name || "" };
    });

  res.json({ incoming, outgoing });
});

app.post("/api/claims/:id/decide", requireUser, wrap(async (req, res) => {
  const c = store.claims.find(x => x.id === req.params.id);
  const it = c && store.items.find(i => i.id === c.item_id);
  if (!c || !it || it.user_id !== req.user.id) return res.status(403).json({ error: "Not allowed." });

  const approve = !!req.body.approve;
  await updateRows("claims", { id: c.id }, { status: approve ? "approved" : "declined" });
  if (approve) {
    await updateRows("items", { id: it.id }, { status: "claimed" });
    await notify(c.claimant_id, "claim_approved", "Request approved", `Your request for "${it.title}" was approved.`, "/app/messages/" + c.id);
  } else {
    await notify(c.claimant_id, "claim_declined", "Request declined", `Your request for "${it.title}" was declined.`, "/app/requests");
  }
  res.json({ ok: true });
}));

app.get("/api/threads", requireUser, (req, res) => {
  const rows = store.claims
    .filter(c => {
      if (c.status !== "approved") return false;
      const it = store.items.find(i => i.id === c.item_id);
      return it && (it.user_id === req.user.id || c.claimant_id === req.user.id);
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(c => {
      const it = store.items.find(i => i.id === c.item_id) || {};
      const partnerId = it.user_id === req.user.id ? c.claimant_id : it.user_id;
      const p = store.users.find(u => u.id === partnerId) || {};
      const msgs = store.messages.filter(m => m.claim_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const unread = msgs.filter(m => m.sender_id !== req.user.id && m.seen === 0).length;
      return {
        ...c, item_title: it.title || "", item_type: it.type || "",
        partner: { id: p.id, name: p.name || "", accent: p.accent || "#1e3a8a", role: p.role || "" },
        lastMessage: msgs[msgs.length - 1] || null, unread
      };
    });
  res.json(rows);
});

app.get("/api/threads/:id", requireUser, wrap(async (req, res) => {
  const c = store.claims.find(x => x.id === req.params.id);
  const it = c && store.items.find(i => i.id === c.item_id);
  if (!c || !it || c.status !== "approved") return res.status(404).json({ error: "Not found" });
  if (it.user_id !== req.user.id && c.claimant_id !== req.user.id) return res.status(403).json({ error: "Not allowed." });

  const hasUnread = store.messages.some(m => m.claim_id === c.id && m.sender_id !== req.user.id && m.seen === 0);
  if (hasUnread) {
    await updateRows("messages", { claim_id: c.id }, { seen: 1 }, { sender_id: req.user.id });
  }

  const msgs = store.messages
    .filter(m => m.claim_id === c.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(m => {
      const s = store.users.find(u => u.id === m.sender_id) || {};
      return { ...m, sender_name: s.name || "", sender_accent: s.accent || "#1e3a8a" };
    });

  const partnerId = it.user_id === req.user.id ? c.claimant_id : it.user_id;
  const p = store.users.find(u => u.id === partnerId) || {};
  res.json({
    claim: { ...c, item_title: it.title, owner_id: it.user_id },
    partner: { id: p.id, name: p.name || "", accent: p.accent || "#1e3a8a", role: p.role || "" },
    messages: msgs
  });
}));

app.post("/api/threads/:id/messages", requireUser, wrap(async (req, res) => {
  const c = store.claims.find(x => x.id === req.params.id);
  const it = c && store.items.find(i => i.id === c.item_id);
  if (!c || !it || c.status !== "approved") return res.status(404).json({ error: "Not found" });
  if (it.user_id !== req.user.id && c.claimant_id !== req.user.id) return res.status(403).json({ error: "Not allowed." });

  const body = String(req.body.body || "").trim();
  if (!body) return res.status(400).json({ error: "Empty message." });

  const id = uid();
  await insertRow("messages", { id, claim_id: c.id, sender_id: req.user.id, body, seen: 0, created_at: now() });
  const other = it.user_id === req.user.id ? c.claimant_id : it.user_id;
  await notify(other, "new_message", "New message", `${req.user.name}: ${body.slice(0, 70)}`, "/app/messages/" + c.id);
  res.json({ ok: true, id });
}));

app.get("/api/notifications", requireUser, (req, res) => {
  res.json(store.notifications.filter(n => n.user_id === req.user.id).sort((a, b) => b.created_at.localeCompare(a.created_at)));
});

app.post("/api/notifications/read", requireUser, wrap(async (req, res) => {
  if (store.notifications.some(n => n.user_id === req.user.id && n.seen === 0)) {
    await updateRows("notifications", { user_id: req.user.id }, { seen: 1 });
  }
  res.json({ ok: true });
}));

app.get("/api/stats", (_req, res) => {
  res.json({
    total: store.items.length,
    lost: store.items.filter(i => i.type === "lost").length,
    found: store.items.filter(i => i.type === "found").length,
    returned: store.items.filter(i => i.status === "returned").length,
    users: store.users.length
  });
});

// ---------- SPA fallback ----------
app.get(["/", "/item/:id", "/login"], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.use((err, _req, res, _next) => {
  console.error("SERVER ERROR:", err.message);
  res.status(500).json({ error: err.message || "Server error" });
});

app.listen(PORT, async () => {
  console.log("ReFind running on port " + PORT);
  try {
    await sync(true);
    console.log("Connected to Google Sheets!");
  } catch (e) {
    console.log("Google Sheets not connected yet:", e.message);
  }
});
