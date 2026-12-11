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
const mongoose = require("mongoose");
const multer = require("multer");
const { OAuth2Client } = require("google-auth-library");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || "";
const isProd = process.env.NODE_ENV === "production";
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.APP_ORIGIN || false, credentials: true }, maxHttpBufferSize: 1e6 });
const googleClient = process.env.GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.GOOGLE_CLIENT_ID) : null;

if (JWT_SECRET.length < 32) { console.error("JWT_SECRET must be at least 32 characters."); process.exit(1); }
if (!process.env.MONGODB_URI) { console.error("MONGODB_URI is required."); process.exit(1); }

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(path.join(__dirname, "uploads"), { maxAge: "7d", immutable: true }));

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, minlength: 3, maxlength: 20, match: /^[a-zA-Z0-9_]+$/ },
  passwordHash: { type: String, select: false },
  googleSub: { type: String, unique: true, sparse: true, select: false },
  email: { type: String, lowercase: true, trim: true, select: false },
  avatar: { type: String, default: "violet" }, avatarUrl: { type: String, default: "" },
  bio: { type: String, maxlength: 160, default: "" },
  role: { type: String, enum: ["user", "moderator", "admin"], default: "user" },
  friends: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  sentRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  xp: { type: Number, default: 0, min: 0 }
}, { timestamps: true });
userSchema.index({ username: 1 }, { unique: true });
const User = mongoose.model("User", userSchema);

const reservedSchema = new mongoose.Schema({ username: { type: String, unique: true, required: true }, reservedAt: { type: Date, default: Date.now } });
const ReservedUsername = mongoose.model("ReservedUsername", reservedSchema);
const roomSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 36 }, slug: { type: String, required: true, unique: true },
  description: { type: String, maxlength: 120, default: "" }, visibility: { type: String, enum: ["public", "private"], default: "public" },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, icon: { type: String, default: "◈" }, createdAt: { type: Date, default: Date.now }
});
const Room = mongoose.model("Room", roomSchema);
const messageSchema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, ref: "Room", required: true }, user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  username: { type: String, required: true, maxlength: 24 }, text: { type: String, required: true, maxlength: 1000 }, createdAt: { type: Date, default: Date.now }
});
messageSchema.index({ room: 1, createdAt: -1 });
const Message = mongoose.model("Message", messageSchema);
const notificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  type: { type: String, required: true }, text: { type: String, required: true, maxlength: 180 },
  read: { type: Boolean, default: false }, createdAt: { type: Date, default: Date.now }
});
const Notification = mongoose.model("Notification", notificationSchema);
const scoreSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  gameId: { type: String, required: true }, score: { type: Number, required: true, min: 0, max: 100000000 }, createdAt: { type: Date, default: Date.now }
});
scoreSchema.index({ gameId: 1, score: -1 });
const Score = mongoose.model("Score", scoreSchema);
const reportSchema = new mongoose.Schema({
  reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  targetType: { type: String, enum: ["user", "message", "room"], required: true },
  targetId: { type: String, required: true, maxlength: 80 }, reason: { type: String, required: true, maxlength: 500 },
  status: { type: String, enum: ["open", "reviewed", "dismissed"], default: "open" }, createdAt: { type: Date, default: Date.now }
});
const Report = mongoose.model("Report", reportSchema);

app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false }));
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false });
function cleanUsername(value) { return String(value || "").trim().toLowerCase(); }
function safeUser(user) { return { id: String(user._id), username: user.username, avatar: user.avatar, avatarUrl: user.avatarUrl || "", bio: user.bio || "", role: user.role, xp: user.xp || 0, level: Math.floor((user.xp || 0) / 500) + 1 }; }
function makeToken(user) { return jwt.sign({ sub: String(user._id), role: user.role }, JWT_SECRET, { expiresIn: "7d", issuer: "sammu-games" }); }
function setAuth(res, user) { res.cookie("sammu_session", makeToken(user), { httpOnly: true, secure: isProd, sameSite: "lax", path: "/", maxAge: 7 * 24 * 60 * 60 * 1000 }); }
async function auth(req, res, next) {
  try {
    const token = req.cookies.sammu_session || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ error: "Sign in required." });
    const payload = jwt.verify(token, JWT_SECRET, { issuer: "sammu-games" });
    const user = await User.findById(payload.sub);
    if (!user) return res.status(401).json({ error: "Session expired." });
    req.user = user; next();
  } catch { return res.status(401).json({ error: "Please sign in again." }); }
}
function staff(req, res, next) { if (!["admin", "moderator"].includes(req.user.role)) return res.status(403).json({ error: "Staff access required." }); next(); }
async function notify(userId, type, text) {
  if (!userId) return;
  await Notification.create({ user: userId, type, text });
  io.to("user:" + String(userId)).emit("notification", { type, text, createdAt: new Date().toISOString() });
}
function roomView(room, count = 0) { return { id: String(room._id), name: room.name, description: room.description, visibility: room.visibility, icon: room.icon, members: count }; }

app.get("/api/status", (_req, res) => res.json({ ok: true, database: mongoose.connection.readyState === 1, googleEnabled: !!googleClient, googleClientId: process.env.GOOGLE_CLIENT_ID || "", aiEnabled: !!(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN) }));
app.post("/api/auth/register", authLimit, async (req, res) => {
  try {
    const username = cleanUsername(req.body.username), password = String(req.body.password || ""), email = String(req.body.email || "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Username must be 3–20 letters, numbers or underscores." });
    if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Password must be 10–128 characters." });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid recovery email." });
    if (await ReservedUsername.exists({ username }) || await User.exists({ username })) return res.status(409).json({ error: "That username is already taken or permanently reserved." });
    const user = await User.create({ username, email: email || undefined, passwordHash: await bcrypt.hash(password, 12), role: process.env.ADMIN_USERNAME && username === cleanUsername(process.env.ADMIN_USERNAME) ? "admin" : "user" });
    setAuth(res, user); res.status(201).json({ user: safeUser(user) });
  } catch (e) { if (e.code === 11000) return res.status(409).json({ error: "That username is already taken." }); console.error("register:", e.message); res.status(500).json({ error: "Could not create account. Try again." }); }
});
app.post("/api/auth/login", authLimit, async (req, res) => {
  try {
    const user = await User.findOne({ username: cleanUsername(req.body.username) }).select("+passwordHash");
    if (!user || !user.passwordHash || !(await bcrypt.compare(String(req.body.password || ""), user.passwordHash))) return res.status(401).json({ error: "Username or password is incorrect." });
    setAuth(res, user); res.json({ user: safeUser(user) });
  } catch (e) { console.error("login:", e.message); res.status(500).json({ error: "Sign-in failed." }); }
});
app.post("/api/auth/google", authLimit, async (req, res) => {
  if (!googleClient) return res.status(503).json({ error: "Google sign-in is not configured yet." });
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: String(req.body.credential || ""), audience: process.env.GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    if (!payload || !payload.sub || !payload.email_verified) return res.status(401).json({ error: "Google account could not be verified." });
    let user = await User.findOne({ googleSub: payload.sub }).select("+googleSub");
    if (!user) {
      const proposed = cleanUsername(req.body.username);
      if (!/^[a-z0-9_]{3,20}$/.test(proposed)) return res.status(409).json({ needsUsername: true, error: "Choose your permanent Sammu username to finish Google registration." });
      if (await User.exists({ username: proposed }) || await ReservedUsername.exists({ username: proposed })) return res.status(409).json({ needsUsername: true, error: "That username is unavailable. Choose another." });
      user = await User.create({ username: proposed, googleSub: payload.sub, email: payload.email, role: process.env.ADMIN_USERNAME && proposed === cleanUsername(process.env.ADMIN_USERNAME) ? "admin" : "user" });
    }
    setAuth(res, user); res.json({ user: safeUser(user) });
  } catch (e) { console.error("google auth:", e.message); res.status(401).json({ error: "Google sign-in could not be completed." }); }
});
app.post("/api/auth/logout", (_req, res) => { res.clearCookie("sammu_session", { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" }); res.json({ ok: true }); });
app.get("/api/me", auth, (req, res) => res.json({ user: safeUser(req.user) }));

app.get("/api/rooms", async (_req, res) => {
  const rooms = await Room.find({ visibility: "public" }).sort({ createdAt: 1 }).limit(50);
  const counts = await Promise.all(rooms.map(r => io.in("room:" + String(r._id)).fetchSockets().then(s => s.length)));
  res.json({ rooms: rooms.map((r, i) => roomView(r, counts[i])) });
});
app.post("/api/rooms", auth, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim(), description = String(req.body.description || "").trim(), visibility = req.body.visibility === "private" ? "private" : "public";
    if (name.length < 3 || name.length > 36) return res.status(400).json({ error: "Server name must be 3–36 characters." });
    const room = await Room.create({ name, description, visibility, owner: req.user._id, slug: crypto.randomBytes(8).toString("hex") });
    res.status(201).json({ room: roomView(room) });
  } catch { res.status(500).json({ error: "Could not create server." }); }
});
app.get("/api/rooms/:id/messages", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid room." });
  const room = await Room.findById(req.params.id);
  if (!room || room.visibility === "private") return res.status(404).json({ error: "Room not found." });
  const messages = await Message.find({ room: room._id }).sort({ createdAt: -1 }).limit(60).lean();
  res.json({ messages: messages.reverse().map(m => ({ username: m.username, text: m.text, createdAt: m.createdAt })) });
});

app.patch("/api/profile", auth, async (req, res) => {
  const bio = String(req.body.bio || "").trim(), avatar = String(req.body.avatar || "violet");
  if (bio.length > 160) return res.status(400).json({ error: "Bio is too long." });
  if (!["violet", "blue", "pink", "green", "orange"].includes(avatar)) return res.status(400).json({ error: "Invalid avatar style." });
  req.user.bio = bio; req.user.avatar = avatar; await req.user.save(); res.json({ user: safeUser(req.user) });
});
const uploadDir = path.join(__dirname, "uploads"); fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({ destination: (_req, _file, cb) => cb(null, uploadDir), filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString("hex") + path.extname(file.originalname).toLowerCase()) });
const upload = multer({ storage, limits: { fileSize: 2 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => cb(null, ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) });
app.post("/api/profile/avatar", auth, (req, res) => upload.single("avatar")(req, res, async err => {
  if (err || !req.file) return res.status(400).json({ error: "Upload a JPG, PNG, WEBP or GIF under 2 MB." });
  req.user.avatarUrl = "/uploads/" + req.file.filename; await req.user.save(); res.json({ user: safeUser(req.user) });
}));

app.get("/api/users/search", auth, async (req, res) => {
  const q = cleanUsername(req.query.username); if (q.length < 3) return res.json({ users: [] });
  const escaped = q.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const users = await User.find({ username: { $regex: "^" + escaped, $options: "i" }, _id: { $ne: req.user._id } }).limit(10);
  res.json({ users: users.map(safeUser) });
});
app.post("/api/friends/request", auth, async (req, res) => {
  const target = await User.findById(req.body.userId);
  if (!target || String(target._id) === String(req.user._id)) return res.status(404).json({ error: "User not found." });
  if (req.user.friends.some(x => String(x) === String(target._id))) return res.status(409).json({ error: "Already friends." });
  if (target.friendRequests.some(x => String(x) === String(req.user._id))) return res.status(409).json({ error: "Request already sent." });
  target.friendRequests.addToSet(req.user._id); req.user.sentRequests.addToSet(target._id);
  await Promise.all([target.save(), req.user.save()]); await notify(target._id, "friend", req.user.username + " sent you a friend request."); res.json({ ok: true });
});
app.post("/api/friends/accept", auth, async (req, res) => {
  const sender = await User.findById(req.body.userId);
  if (!sender || !req.user.friendRequests.some(x => String(x) === String(sender._id))) return res.status(404).json({ error: "Friend request not found." });
  req.user.friendRequests.pull(sender._id); req.user.friends.addToSet(sender._id);
  sender.sentRequests.pull(req.user._id); sender.friends.addToSet(req.user._id);
  await Promise.all([req.user.save(), sender.save()]); await notify(sender._id, "friend", req.user.username + " accepted your friend request."); res.json({ ok: true });
});
app.get("/api/friends", auth, async (req, res) => {
  const [friends, requests] = await Promise.all([User.find({ _id: { $in: req.user.friends } }), User.find({ _id: { $in: req.user.friendRequests } })]);
  res.json({ friends: friends.map(safeUser), requests: requests.map(safeUser) });
});
app.get("/api/notifications", auth, async (req, res) => {
  const items = await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(50).lean(); res.json({ notifications: items });
});
app.post("/api/notifications/read", auth, async (req, res) => { await Notification.updateMany({ user: req.user._id }, { $set: { read: true } }); res.json({ ok: true }); });

const games = [
  { id: "orbit-dash", name: "Orbit Dash", description: "A quick reflex challenge through the stars.", icon: "🚀", category: "Arcade", status: "Coming soon" },
  { id: "memory-matrix", name: "Memory Matrix", description: "Remember the pattern. Beat your best.", icon: "🧠", category: "Puzzle", status: "Coming soon" },
  { id: "cosmic-click", name: "Cosmic Click", description: "A tiny click-speed challenge.", icon: "✨", category: "Casual", status: "Coming soon" },
  { id: "neon-runner", name: "Neon Runner", description: "Dodge, survive and chase a new high score.", icon: "🏃", category: "Action", status: "Coming soon" },
  { id: "galaxy-quiz", name: "Galaxy Quiz", description: "Test your knowledge across the universe.", icon: "🌌", category: "Trivia", status: "Coming soon" },
  { id: "pixel-pairs", name: "Pixel Pairs", description: "Find matching pairs in fewer moves.", icon: "🎮", category: "Puzzle", status: "Coming soon" }
];
app.get("/api/games", (_req, res) => res.json({ games }));
app.post("/api/scores", auth, async (req, res) => {
  const gameId = String(req.body.gameId || ""), score = Number(req.body.score);
  if (!games.some(g => g.id === gameId) || !Number.isSafeInteger(score) || score < 0 || score > 100000000) return res.status(400).json({ error: "Invalid score." });
  await Score.create({ user: req.user._id, gameId, score }); req.user.xp += Math.min(100, Math.floor(score / 100)); await req.user.save(); res.json({ ok: true, xp: req.user.xp });
});
app.get("/api/leaderboard", async (_req, res) => {
  const leaders = await Score.aggregate([
    { $group: { _id: "$user", score: { $sum: "$score" } } }, { $sort: { score: -1 } }, { $limit: 25 },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "user" } }, { $unwind: "$user" },
    { $project: { username: "$user.username", avatar: "$user.avatar", xp: "$user.xp", score: 1 } }
  ]);
  res.json({ leaders });
});

app.post("/api/ai/chat", auth, async (req, res) => {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) return res.status(503).json({ error: "Sammu AI is resting while its provider is configured." });
  const prompt = String(req.body.message || "").trim(); if (!prompt || prompt.length > 1500) return res.status(400).json({ error: "Message must be 1–1500 characters." });
  try {
    const model = process.env.CF_CHAT_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const url = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
    const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [
      { role: "system", content: "You are Sammu AI, a friendly, teen-safe assistant. Be helpful, concise and welcoming. Do not provide instructions for dangerous activities, wrongdoing, sexual content, or sharing private secrets. You can speak English or casual Hinglish." },
      { role: "user", content: prompt }
    ] }) });
    const data = await response.json(); if (!response.ok) throw new Error("AI provider returned " + response.status);
    const reply = data.result && (data.result.response || data.result.text); if (!reply) throw new Error("AI provider returned no text");
    res.json({ reply });
  } catch (e) { console.error("AI:", e.message); res.status(502).json({ error: "Sammu AI could not reply just now. Try again soon." }); }
});
app.post("/api/ai/image", auth, async (req, res) => {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) return res.status(503).json({ error: "Image generation is not configured yet." });
  const prompt = String(req.body.prompt || "").trim(); if (!prompt || prompt.length > 500) return res.status(400).json({ error: "Prompt must be 1–500 characters." });
  try {
    const model = process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell";
    const url = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
    const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ prompt }) });
    if (!response.ok) throw new Error("Image provider returned " + response.status);
    const buffer = Buffer.from(await response.arrayBuffer()); if (!buffer.length || buffer.length > 8 * 1024 * 1024) throw new Error("Invalid image response");
    res.json({ image: "data:image/png;base64," + buffer.toString("base64") });
  } catch (e) { console.error("AI image:", e.message); res.status(502).json({ error: "Image generation failed. Try again later." }); }
});

app.get("/api/admin/overview", auth, staff, async (_req, res) => {
  const [users, rooms, reports, openReports] = await Promise.all([User.countDocuments(), Room.countDocuments(), Report.countDocuments(), Report.countDocuments({ status: "open" })]);
  res.json({ users, rooms, reports, openReports });
});
app.post("/api/reports", auth, async (req, res) => {
  const targetType = String(req.body.targetType || ""), targetId = String(req.body.targetId || ""), reason = String(req.body.reason || "").trim();
  if (!["user", "message", "room"].includes(targetType) || !targetId || targetId.length > 80 || reason.length < 5 || reason.length > 500) return res.status(400).json({ error: "Please provide a valid report." });
  await Report.create({ reporter: req.user._id, targetType, targetId, reason }); res.json({ ok: true });
});
app.get("/api/admin/reports", auth, staff, async (_req, res) => {
  const reports = await Report.find({ status: "open" }).sort({ createdAt: -1 }).limit(100).lean(); res.json({ reports });
});
app.patch("/api/admin/reports/:id", auth, staff, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid report." });
  const status = ["reviewed", "dismissed"].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: "Invalid status." });
  await Report.findByIdAndUpdate(req.params.id, { status }); res.json({ ok: true });
});
app.delete("/api/admin/users/:id", auth, (req, res, next) => req.user.role === "admin" ? next() : res.status(403).json({ error: "Admin access required." }), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid user." });
  const target = await User.findById(req.params.id); if (!target || target.role === "admin") return res.status(404).json({ error: "User not found." });
  await ReservedUsername.updateOne({ username: target.username }, { $setOnInsert: { username: target.username } }, { upsert: true });
  await User.deleteOne({ _id: target._id }); res.json({ ok: true, usernameReserved: true });
});

io.use(async (socket, next) => {
  try {
    const cookieHeader = socket.handshake.headers.cookie || "";\n    const cookieToken = (cookieHeader.match(/(?:^|;\\s*)sammu_session=([^;]+)/) || [])[1];\n    const token = (socket.handshake.auth && socket.handshake.auth.token) || (cookieToken ? decodeURIComponent(cookieToken) : "");
    if (token) {
      const payload = jwt.verify(token, JWT_SECRET, { issuer: "sammu-games" });
      const user = await User.findById(payload.sub); if (!user) return next(new Error("Session expired"));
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
      if (!mongoose.isValidObjectId(roomId)) return callback && callback({ error: "Invalid room." });
      const room = await Room.findById(roomId); if (!room || room.visibility !== "public") return callback && callback({ error: "This room is unavailable." });
      const joined = [...socket.rooms].find(r => r.startsWith("room:")); if (joined) socket.leave(joined);
      const key = "room:" + String(room._id); await socket.join(key);
      const history = await Message.find({ room: room._id }).sort({ createdAt: -1 }).limit(50).lean();
      callback && callback({ ok: true, messages: history.reverse().map(m => ({ username: m.username, text: m.text, createdAt: m.createdAt })) });
      io.to(key).emit("roomPresence", { count: (await io.in(key).fetchSockets()).length });
    } catch { callback && callback({ error: "Could not join room." }); }
  });
  let lastMessage = 0;
  socket.on("chatMessage", async payload => {
    try {
      const now = Date.now(); if (now - lastMessage < 650) return socket.emit("chatError", "Slow down a little."); lastMessage = now;
      const roomKey = [...socket.rooms].find(r => r.startsWith("room:")), text = String(payload && payload.text || "").trim();
      if (!roomKey || !text || text.length > 1000) return;
      const username = socket.user ? socket.user.username : socket.guestName;
      const message = await Message.create({ room: roomKey.slice(5), user: socket.user ? socket.user.id : null, username, text });
      io.to(roomKey).emit("message", { username, text, createdAt: message.createdAt });
    } catch (e) { console.error("chat:", e.message); }
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
mongoose.connect(process.env.MONGODB_URI, { autoIndex: true }).then(async () => {
  for (const seed of [
    { slug: "cosmic-hangout", name: "Cosmic Hangout", description: "Meet explorers from across the universe.", icon: "🌌" },
    { slug: "game-lounge", name: "Game Lounge", description: "Talk games, share tips and find teammates.", icon: "🎮" },
    { slug: "chill-zone", name: "Chill Zone", description: "A relaxed place to say hello.", icon: "✨" }
  ]) await Room.updateOne({ slug: seed.slug }, { $setOnInsert: { ...seed, visibility: "public" } }, { upsert: true });
  server.listen(PORT, "0.0.0.0", () => console.log("Sammu Games 2.0 listening on port " + PORT));
}).catch(err => { console.error("MongoDB connection failed:", err.message); process.exit(1); });
