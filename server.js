"use strict";
require("dotenv").config();

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const http = require("http");
const express = require("express");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { Server } = require("socket.io");
const { initializeFirebaseAdmin } = require("./lib/firebase-admin");

const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET || "";
const isProd = process.env.NODE_ENV === "production";
if (JWT_SECRET.length < 32) throw new Error("JWT_SECRET must be at least 32 characters.");
const db = initializeFirebaseAdmin();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.APP_ORIGIN || false, credentials: true },
  maxHttpBufferSize: 1e6
});
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(path.join(__dirname, "uploads"), { maxAge: "7d", immutable: true }));
app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false }));
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false });

const users = db.collection("users");
const usernames = db.collection("reservedUsernames");
const rooms = db.collection("rooms");
const notifications = db.collection("notifications");
const scores = db.collection("scores");
const reports = db.collection("reports");

const nowIso = () => new Date().toISOString();
const cleanUsername = value => String(value || "").trim().toLowerCase();
const safeUser = user => ({
  id: user.id, username: user.username, avatar: user.avatar || "violet",
  avatarUrl: user.avatarUrl || "", bio: user.bio || "", role: user.role || "user",
  xp: user.xp || 0, level: Math.floor((user.xp || 0) / 500) + 1
});
const makeToken = user => jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: "7d", issuer: "sammu-games" });
function setAuth(res, user) {
  res.cookie("sammu_session", makeToken(user), {
    httpOnly: true, secure: isProd, sameSite: "lax", path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}
async function getUser(id) {
  if (!id || typeof id !== "string") return null;
  const snap = await users.doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}
async function auth(req, res, next) {
  try {
    const token = req.cookies.sammu_session || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ error: "Sign in required." });
    const payload = jwt.verify(token, JWT_SECRET, { issuer: "sammu-games" });
    const user = await getUser(payload.sub);
    if (!user || user.deletedAt) return res.status(401).json({ error: "Session expired." });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Please sign in again." });
  }
}
async function optionalAuth(req, _res, next) {
  try {
    const token = req.cookies.sammu_session || (req.headers.authorization || "").replace(/^Bearer\\s+/i, "");
    if (token) {
      const payload = jwt.verify(token, JWT_SECRET, { issuer: "sammu-games" });
      const user = await getUser(payload.sub);
      if (user && !user.deletedAt) req.user = user;
    }
  } catch {}
  next();
}
function staff(req, res, next) {
  if (!["admin", "moderator"].includes(req.user.role)) return res.status(403).json({ error: "Staff access required." });
  next();
}
async function notify(userId, type, textValue) {
  if (!userId) return;
  const item = { userId, type, text: String(textValue).slice(0, 180), read: false, createdAt: nowIso() };
  await notifications.doc(crypto.randomUUID()).set(item);
  io.to("user:" + userId).emit("notification", { type, text: item.text, createdAt: item.createdAt });
}
function roomView(room, count = 0) {
  return { id: room.id, name: room.name, description: room.description || "", visibility: room.visibility, icon: room.icon || "◈", members: count };
}
function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
const games = [
  { id: "orbit-dash", name: "Orbit Dash", description: "A quick reflex challenge through the stars.", icon: "🚀", category: "Arcade", status: "Coming soon" },
  { id: "memory-matrix", name: "Memory Matrix", description: "Remember the pattern. Beat your best.", icon: "🧠", category: "Puzzle", status: "Coming soon" },
  { id: "cosmic-click", name: "Cosmic Click", description: "A tiny click-speed challenge.", icon: "✨", category: "Casual", status: "Playable" },
  { id: "neon-runner", name: "Neon Runner", description: "Dodge, survive and chase a new high score.", icon: "🏃", category: "Action", status: "Coming soon" },
  { id: "galaxy-quiz", name: "Galaxy Quiz", description: "Test your knowledge across the universe.", icon: "🌌", category: "Trivia", status: "Coming soon" },
  { id: "pixel-pairs", name: "Pixel Pairs", description: "Find matching pairs in fewer moves.", icon: "🎮", category: "Puzzle", status: "Coming soon" }
];

app.get("/api/status", (_req, res) => res.json({
  ok: true, database: true, databaseProvider: "firestore",
  aiEnabled: !!(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN)
}));

app.post("/api/auth/register", authLimit, asyncRoute(async (req, res) => {
  const username = cleanUsername(req.body.username);
  const password = String(req.body.password || "");
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Username must be 3–20 letters, numbers or underscores." });
  if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Password must be 10–128 characters." });
  const id = crypto.randomUUID();
  const role = process.env.ADMIN_USERNAME && username === cleanUsername(process.env.ADMIN_USERNAME) ? "admin" : "user";
  const user = {
    username, passwordHash: await bcrypt.hash(password, 12), avatar: "violet",
    avatarUrl: "", bio: "", role, friends: [], friendRequests: [], sentRequests: [],
    xp: 0, createdAt: nowIso(), updatedAt: nowIso()
  };
  const reservation = usernames.doc(username);
  await db.runTransaction(async tx => {
    const existing = await tx.get(reservation);
    if (existing.exists) throw Object.assign(new Error("USERNAME_TAKEN"), { code: "USERNAME_TAKEN" });
    tx.create(reservation, { username, userId: id, reservedAt: nowIso(), active: true });
    tx.create(users.doc(id), user);
  }).catch(err => {
    if (err.code === "USERNAME_TAKEN") return res.status(409).json({ error: "That username is already taken or permanently reserved." });
    throw err;
  });
  if (res.headersSent) return;
  const created = { id, ...user };
  setAuth(res, created);
  res.status(201).json({ user: safeUser(created) });
}));

app.post("/api/auth/login", authLimit, asyncRoute(async (req, res) => {
  const username = cleanUsername(req.body.username);
  const reservation = await usernames.doc(username).get();
  const id = reservation.exists ? reservation.data().userId : null;
  const user = id ? await getUser(id) : null;
  if (!user || user.deletedAt || !(await bcrypt.compare(String(req.body.password || ""), user.passwordHash || ""))) {
    return res.status(401).json({ error: "Username or password is incorrect." });
  }
  setAuth(res, user);
  res.json({ user: safeUser(user) });
}));
app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie("sammu_session", { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" });
  res.json({ ok: true });
});
app.get("/api/me", auth, (req, res) => res.json({ user: safeUser(req.user) }));

app.get("/api/rooms", optionalAuth, asyncRoute(async (req, res) => {
  const snap = await rooms.where("visibility", "==", "public").limit(50).get();
  const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  if (req.user) {
    const owned = await rooms.where("ownerId", "==", req.user.id).limit(20).get();
    owned.docs.filter(d => d.data().visibility === "private").forEach(d => list.push({ id: d.id, ...d.data() }));
  }
  const counts = await Promise.all(list.map(r => io.in("room:" + r.id).fetchSockets().then(s => s.length)));
  res.json({ rooms: list.map((r, i) => roomView(r, counts[i])) });
}));
app.post("/api/rooms", auth, asyncRoute(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const description = String(req.body.description || "").trim();
  const visibility = req.body.visibility === "private" ? "private" : "public";
  if (name.length < 3 || name.length > 36 || description.length > 120) return res.status(400).json({ error: "Check the server name and description lengths." });
  const id = crypto.randomUUID();
  const room = { name, description, visibility, ownerId: req.user.id, slug: crypto.randomBytes(8).toString("hex"), icon: "◈", createdAt: nowIso() };
  await rooms.doc(id).create(room);
  res.status(201).json({ room: roomView({ id, ...room }) });
}));
app.get("/api/rooms/:id/messages", asyncRoute(async (req, res) => {
  const roomSnap = await rooms.doc(String(req.params.id)).get();
  if (!roomSnap.exists || roomSnap.data().visibility !== "public") return res.status(404).json({ error: "Room not found." });
  const snap = await rooms.doc(req.params.id).collection("messages").orderBy("createdAt", "desc").limit(60).get();
  const messages = snap.docs.map(d => d.data()).reverse();
  res.json({ messages });
}));

app.patch("/api/profile", auth, asyncRoute(async (req, res) => {
  const bio = String(req.body.bio || "").trim();
  const avatar = String(req.body.avatar || "violet");
  if (bio.length > 160) return res.status(400).json({ error: "Bio is too long." });
  if (!["violet", "blue", "pink", "green", "orange"].includes(avatar)) return res.status(400).json({ error: "Invalid avatar style." });
  await users.doc(req.user.id).update({ bio, avatar, updatedAt: nowIso() });
  res.json({ user: safeUser({ ...req.user, bio, avatar }) });
}));
const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString("hex") + path.extname(file.originalname).toLowerCase())
});
const upload = multer({
  storage, limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype))
});
app.post("/api/profile/avatar", auth, (req, res) => upload.single("avatar")(req, res, async err => {
  if (err || !req.file) return res.status(400).json({ error: "Upload a JPG, PNG, WEBP or GIF under 2 MB." });
  try {
    const avatarUrl = "/uploads/" + req.file.filename;
    await users.doc(req.user.id).update({ avatarUrl, updatedAt: nowIso() });
    res.json({ user: safeUser({ ...req.user, avatarUrl }) });
  } catch (e) { res.status(500).json({ error: "Could not save profile picture." }); }
}));

app.get("/api/users/search", auth, asyncRoute(async (req, res) => {
  const q = cleanUsername(req.query.username);
  if (q.length < 3) return res.json({ users: [] });
  const snap = await users.orderBy("username").startAt(q).endAt(q + "\uf8ff").limit(20).get();
  res.json({ users: snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(u => u.id !== req.user.id && !u.deletedAt).slice(0, 10).map(safeUser) });
}));
app.post("/api/friends/request", auth, asyncRoute(async (req, res) => {
  const targetId = String(req.body.userId || "");
  if (!targetId || targetId === req.user.id) return res.status(404).json({ error: "User not found." });
  const targetRef = users.doc(targetId), meRef = users.doc(req.user.id);
  let outcome = "ok";
  await db.runTransaction(async tx => {
    const [meSnap, targetSnap] = await Promise.all([tx.get(meRef), tx.get(targetRef)]);
    if (!targetSnap.exists || !meSnap.exists) { outcome = "missing"; return; }
    const me = meSnap.data(), target = targetSnap.data();
    if ((me.friends || []).includes(targetId)) { outcome = "friends"; return; }
    if ((target.friendRequests || []).includes(req.user.id)) { outcome = "pending"; return; }
    tx.update(targetRef, { friendRequests: [...new Set([...(target.friendRequests || []), req.user.id])] });
    tx.update(meRef, { sentRequests: [...new Set([...(me.sentRequests || []), targetId])] });
  });
  if (outcome === "missing") return res.status(404).json({ error: "User not found." });
  if (outcome === "friends") return res.status(409).json({ error: "Already friends." });
  if (outcome === "pending") return res.status(409).json({ error: "Request already sent." });
  await notify(targetId, "friend", req.user.username + " sent you a friend request.");
  res.json({ ok: true });
}));
app.post("/api/friends/accept", auth, asyncRoute(async (req, res) => {
  const senderId = String(req.body.userId || "");
  const meRef = users.doc(req.user.id), senderRef = users.doc(senderId);
  let accepted = false;
  await db.runTransaction(async tx => {
    const [meSnap, senderSnap] = await Promise.all([tx.get(meRef), tx.get(senderRef)]);
    if (!meSnap.exists || !senderSnap.exists) return;
    const me = meSnap.data(), sender = senderSnap.data();
    if (!(me.friendRequests || []).includes(senderId)) return;
    tx.update(meRef, {
      friendRequests: (me.friendRequests || []).filter(x => x !== senderId),
      friends: [...new Set([...(me.friends || []), senderId])]
    });
    tx.update(senderRef, {
      sentRequests: (sender.sentRequests || []).filter(x => x !== req.user.id),
      friends: [...new Set([...(sender.friends || []), req.user.id])]
    });
    accepted = true;
  });
  if (!accepted) return res.status(404).json({ error: "Friend request not found." });
  await notify(senderId, "friend", req.user.username + " accepted your friend request.");
  res.json({ ok: true });
}));
app.get("/api/friends", auth, asyncRoute(async (req, res) => {
  const ids = [...new Set([...(req.user.friends || []), ...(req.user.friendRequests || [])])].slice(0, 100);
  const docs = await Promise.all(ids.map(id => users.doc(id).get()));
  const byId = new Map(docs.filter(d => d.exists).map(d => [d.id, safeUser({ id: d.id, ...d.data() })]));
  res.json({
    friends: (req.user.friends || []).map(id => byId.get(id)).filter(Boolean),
    requests: (req.user.friendRequests || []).map(id => byId.get(id)).filter(Boolean)
  });
}));
app.get("/api/notifications", auth, asyncRoute(async (req, res) => {
  const snap = await notifications.where("userId", "==", req.user.id).limit(100).get();
  const items = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
  res.json({ notifications: items });
}));
app.post("/api/notifications/read", auth, asyncRoute(async (req, res) => {
  const snap = await notifications.where("userId", "==", req.user.id).limit(400).get();
  const batch = db.batch();
  snap.docs.filter(d => !d.data().read).forEach(d => batch.update(d.ref, { read: true }));
  await batch.commit();
  res.json({ ok: true });
}));

app.get("/api/games", (_req, res) => res.json({ games }));
app.post("/api/scores", auth, asyncRoute(async (req, res) => {
  const gameId = String(req.body.gameId || "");
  const score = Number(req.body.score);
  if (!games.some(g => g.id === gameId) || !Number.isSafeInteger(score) || score < 0 || score > 100000000) return res.status(400).json({ error: "Invalid score." });
  const xpGain = Math.min(100, Math.floor(score / 100));
  const scoreId = crypto.randomUUID();
  await db.runTransaction(async tx => {
    const ref = users.doc(req.user.id), snap = await tx.get(ref);
    if (!snap.exists) throw new Error("User not found.");
    const xp = (snap.data().xp || 0) + xpGain;
    tx.create(scores.doc(scoreId), { userId: req.user.id, username: req.user.username, gameId, score, createdAt: nowIso() });
    tx.update(ref, { xp, updatedAt: nowIso() });
  });
  res.json({ ok: true, xp: (req.user.xp || 0) + xpGain });
}));
app.get("/api/leaderboard", asyncRoute(async (_req, res) => {
  const snap = await scores.orderBy("score", "desc").limit(250).get();
  const totals = new Map();
  snap.docs.forEach(d => {
    const s = d.data(), old = totals.get(s.userId) || { username: s.username, score: 0 };
    old.score += s.score;
    totals.set(s.userId, old);
  });
  const leaders = [...totals.entries()].map(([id, value]) => ({ id, ...value })).sort((a, b) => b.score - a.score).slice(0, 25);
  res.json({ leaders });
}));

app.post("/api/ai/chat", auth, asyncRoute(async (req, res) => {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) return res.status(503).json({ error: "Sammu AI is resting while its provider is configured." });
  const prompt = String(req.body.message || "").trim();
  if (!prompt || prompt.length > 1500) return res.status(400).json({ error: "Message must be 1–1500 characters." });
  try {
    const model = process.env.CF_CHAT_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const url = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
    const response = await fetch(url, {
      method: "POST", headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [
        { role: "system", content: "You are Sammu AI, a friendly, teen-safe assistant. Be helpful, concise and welcoming. Do not provide instructions for dangerous activities, wrongdoing, sexual content, or sharing private secrets. You can speak English or casual Hinglish." },
        { role: "user", content: prompt }
      ] })
    });
    const data = await response.json();
    if (!response.ok) throw new Error("AI provider returned " + response.status);
    const reply = data.result && (data.result.response || data.result.text);
    if (!reply) throw new Error("AI provider returned no text");
    res.json({ reply });
  } catch (e) { console.error("AI:", e.message); res.status(502).json({ error: "Sammu AI could not reply just now. Try again soon." }); }
}));
app.post("/api/ai/image", auth, asyncRoute(async (req, res) => {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) return res.status(503).json({ error: "Image generation is not configured yet." });
  const prompt = String(req.body.prompt || "").trim();
  if (!prompt || prompt.length > 500) return res.status(400).json({ error: "Prompt must be 1–500 characters." });
  try {
    const model = process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell";
    const url = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
    const response = await fetch(url, {
      method: "POST", headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt })
    });
    if (!response.ok) throw new Error("Image provider returned " + response.status);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 8 * 1024 * 1024) throw new Error("Invalid image response");
    res.json({ image: "data:image/png;base64," + buffer.toString("base64") });
  } catch (e) { console.error("AI image:", e.message); res.status(502).json({ error: "Image generation failed. Try again later." }); }
}));

app.get("/api/admin/overview", auth, staff, asyncRoute(async (_req, res) => {
  const [u, r, p] = await Promise.all([
    users.count().get(), rooms.count().get(), reports.count().get()
  ]);
  const open = await reports.where("status", "==", "open").count().get();
  res.json({ users: u.data().count, rooms: r.data().count, reports: p.data().count, openReports: open.data().count });
}));
app.post("/api/reports", auth, asyncRoute(async (req, res) => {
  const targetType = String(req.body.targetType || "");
  const targetId = String(req.body.targetId || "");
  const reason = String(req.body.reason || "").trim();
  if (!["user", "message", "room"].includes(targetType) || !targetId || targetId.length > 80 || reason.length < 5 || reason.length > 500) return res.status(400).json({ error: "Please provide a valid report." });
  await reports.doc(crypto.randomUUID()).create({ reporterId: req.user.id, targetType, targetId, reason, status: "open", createdAt: nowIso() });
  res.json({ ok: true });
}));
app.get("/api/admin/reports", auth, staff, asyncRoute(async (_req, res) => {
  const snap = await reports.where("status", "==", "open").limit(100).get();
  res.json({ reports: snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
}));
app.patch("/api/admin/reports/:id", auth, staff, asyncRoute(async (req, res) => {
  const status = ["reviewed", "dismissed"].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: "Invalid status." });
  const ref = reports.doc(String(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ error: "Report not found." });
  await ref.update({ status, reviewedAt: nowIso(), reviewedBy: req.user.id });
  res.json({ ok: true });
}));
app.delete("/api/admin/users/:id", auth, (req, res, next) =>
  req.user.role === "admin" ? next() : res.status(403).json({ error: "Admin access required." }),
  asyncRoute(async (req, res) => {
    const ref = users.doc(String(req.params.id));
    const snap = await ref.get();
    if (!snap.exists || snap.data().role === "admin") return res.status(404).json({ error: "User not found." });
    const target = snap.data();
    await db.runTransaction(async tx => {
      tx.update(ref, { deletedAt: nowIso(), passwordHash: null, friends: [], friendRequests: [], sentRequests: [] });
      tx.set(usernames.doc(target.username), { username: target.username, userId: null, active: false, reservedAt: nowIso() });
    });
    res.json({ ok: true, usernameReserved: true });
  })
);

io.use(async (socket, next) => {
  try {
    const cookieHeader = socket.handshake.headers.cookie || "";
    const cookieToken = (cookieHeader.match(/(?:^|;\s*)sammu_session=([^;]+)/) || [])[1];
    const token = (socket.handshake.auth && socket.handshake.auth.token) || (cookieToken ? decodeURIComponent(cookieToken) : "");
    if (token) {
      const payload = jwt.verify(token, JWT_SECRET, { issuer: "sammu-games" });
      const user = await getUser(payload.sub);
      if (!user || user.deletedAt) return next(new Error("Session expired"));
      socket.user = safeUser(user);
    }
    socket.guestName = String(socket.handshake.auth && socket.handshake.auth.guestName || "Guest explorer").replace(/[^a-zA-Z0-9 _-]/g, "").slice(0, 20) || "Guest explorer";
    next();
  } catch { next(new Error("Authentication failed")); }
});
io.on("connection", socket => {
  if (socket.user) socket.join("user:" + socket.user.id);
  socket.on("joinRoom", async (roomId, callback) => {
    try {
      const roomSnap = await rooms.doc(String(roomId || "")).get();
      if (!roomSnap.exists) return callback && callback({ error: "This room is unavailable." });
      const room = { id: roomSnap.id, ...roomSnap.data() };
      if (room.visibility === "private" && (!socket.user || room.ownerId !== socket.user.id)) return callback && callback({ error: "This private server is only available to its owner right now." });
      const joined = [...socket.rooms].find(r => r.startsWith("room:"));
      if (joined) await socket.leave(joined);
      const key = "room:" + room.id;
      await socket.join(key);
      const history = await rooms.doc(room.id).collection("messages").orderBy("createdAt", "desc").limit(50).get();
      callback && callback({ ok: true, messages: history.docs.map(d => d.data()).reverse() });
      io.to(key).emit("roomPresence", { count: (await io.in(key).fetchSockets()).length });
    } catch { callback && callback({ error: "Could not join room." }); }
  });
  let lastMessage = 0;
  socket.on("chatMessage", async payload => {
    try {
      const now = Date.now();
      if (now - lastMessage < 650) return socket.emit("chatError", "Slow down a little.");
      lastMessage = now;
      const roomKey = [...socket.rooms].find(r => r.startsWith("room:"));
      const textValue = String(payload && payload.text || "").trim();
      if (!roomKey || !textValue || textValue.length > 1000) return;
      const roomId = roomKey.slice(5);
      const roomSnap = await rooms.doc(roomId).get();
      if (!roomSnap.exists) return socket.leave(roomKey);
      const username = socket.user ? socket.user.username : socket.guestName;
      const message = { username, text: textValue, createdAt: nowIso() };
      await rooms.doc(roomId).collection("messages").doc(crypto.randomUUID()).create(message);
      io.to(roomKey).emit("message", message);
    } catch (e) { console.error("chat:", e.message); }
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((err, _req, res, _next) => {
  console.error("Request failed:", err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function seedRooms() {
  const seed = [
    { slug: "cosmic-hangout", name: "Cosmic Hangout", description: "Meet explorers from across the universe.", icon: "🌌" },
    { slug: "game-lounge", name: "Game Lounge", description: "Talk games, share tips and find teammates.", icon: "🎮" },
    { slug: "chill-zone", name: "Chill Zone", description: "A relaxed place to say hello.", icon: "✨" }
  ];
  for (const item of seed) {
    const found = await rooms.where("slug", "==", item.slug).limit(1).get();
    if (found.empty) await rooms.doc(crypto.randomUUID()).create({ ...item, visibility: "public", ownerId: null, createdAt: nowIso() });
  }
}
seedRooms().then(() => {
  server.listen(PORT, "0.0.0.0", () => console.log("Sammu Games 2.0 listening on port " + PORT + " (Firestore)"));
}).catch(err => {
  console.error("Firestore startup failed:", err.message);
  process.exit(1);
});
