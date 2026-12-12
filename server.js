"use strict";
require("dotenv").config();
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const app = express();
// Trust the single Cloudflare Tunnel reverse-proxy hop so express-rate-limit
// can safely read the forwarded client IP. Set TRUST_PROXY_HOPS only if the
// deployment has a different, known proxy chain.
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS || 1);
app.set("trust proxy", TRUST_PROXY_HOPS);
const server = http.createServer(app);
const io = new Server(server, {
  // The browser connects to this same-origin server through Cloudflare Tunnel.
  // Allow the tunnel origin and prefer HTTP long-polling before WebSocket upgrade.
  cors: { origin: true, credentials: true },
  transports: ["polling", "websocket"],
  allowUpgrades: true,
  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 1e6
});
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 240, standardHeaders: "draft-7", legacyHeaders: false }));

const nowIso = () => new Date().toISOString();
const cleanName = value => String(value || "Explorer").trim().replace(/[^a-zA-Z0-9_ -]/g, "").slice(0, 20) || "Explorer";
const games = [
  { id: "orbit-dash", name: "Orbit Dash", description: "A quick reflex challenge through the stars.", icon: "🚀", category: "Arcade", status: "Coming soon" },
  { id: "memory-matrix", name: "Memory Matrix", description: "Remember the pattern. Beat your best.", icon: "🧠", category: "Puzzle", status: "Coming soon" },
  { id: "cosmic-click", name: "Cosmic Click", description: "A tiny click-speed challenge.", icon: "✨", category: "Casual", status: "Playable" },
  { id: "neon-runner", name: "Neon Runner", description: "Dodge, survive and chase a new high score.", icon: "🏃", category: "Action", status: "Coming soon" },
  { id: "galaxy-quiz", name: "Galaxy Quiz", description: "Test your knowledge across the universe.", icon: "🌌", category: "Trivia", status: "Coming soon" },
  { id: "pixel-pairs", name: "Pixel Pairs", description: "Find matching pairs in fewer moves.", icon: "🎮", category: "Puzzle", status: "Coming soon" }
];

// Rooms, chat history and scores stay in RAM and reset when the server restarts.
const rooms = new Map();
const scores = [];
function addRoom(data) {
  const room = { id: crypto.randomUUID(), messages: [], createdAt: nowIso(), ...data };
  rooms.set(room.id, room);
  return room;
}
[
  ["cosmic-hangout","Cosmic Hangout","Meet explorers and make new friends.","🌌"],
  ["game-lounge","Game Lounge","Find teammates, share tips and talk games.","🎮"],
  ["chill-zone","Chill Zone","A relaxed corner to hang out and unwind.","✨"],
  ["dino-planet","Dino Planet","A prehistoric world for dinosaur fans.","🦖"],
  ["anime-universe","Anime Universe","Discuss favourite shows, characters and worlds.","🌸"],
  ["music-room","Music Room","Share tracks and discover new sounds.","🎧"],
  ["meme-station","Meme Station","Bring your funniest clean memes and jokes.","😂"],
  ["builders-bay","Builders Bay","Show projects, ideas, art and creations.","🛠️"],
  ["space-explorers","Space Explorers","Discover galaxies, planets and cosmic mysteries.","🪐"],
  ["sports-arena","Sports Arena","Talk matches, teams and friendly challenges.","🏆"],
  ["pixel-arcade","Pixel Arcade","Retro games, high scores and arcade vibes.","👾"],
  ["art-galaxy","Art Galaxy","Share sketches, designs and creative inspiration.","🎨"],
  ["book-nook","Book Nook","A quiet place for stories and reading recommendations.","📚"],
  ["tech-lab","Tech Lab","Explore coding, gadgets and cool technology.","💡"],
  ["pet-paradise","Pet Paradise","Share pet stories and adorable animal moments.","🐾"],
  ["global-square","Global Square","Meet the wider SammuVerse community.","🌍"]
].forEach(([slug,name,description,icon]) => addRoom({ slug,name,description,icon }));
const roomView = room => ({
  id: room.id, name: room.name, description: room.description || "", visibility: "public",
  icon: room.icon || "◈", members: io.sockets.adapter.rooms.get("room:" + room.id)?.size || 0
});

app.get("/api/status", (_req, res) => res.json({
  ok: true, database: false, databaseProvider: "memory",
  aiEnabled: !!(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN)
}));
app.get("/api/games", (_req, res) => res.json({ games }));
app.get("/api/rooms", (_req, res) => res.json({ rooms: [...rooms.values()].map(roomView) }));
app.post("/api/rooms", (req, res) => {
  const name = String(req.body.name || "").trim();
  const description = String(req.body.description || "").trim();
  if (name.length < 3 || name.length > 36 || description.length > 120) {
    return res.status(400).json({ error: "Check the server name and description lengths." });
  }
  const room = addRoom({ name, description, icon: "◈" });
  res.status(201).json({ room: roomView(room) });
});
app.get("/api/rooms/:id/messages", (req, res) => {
  const room = rooms.get(String(req.params.id));
  if (!room) return res.status(404).json({ error: "Room not found." });
  res.json({ messages: room.messages.slice(-60) });
});
app.post("/api/rooms/:id/messages", (req, res) => {
  const room = rooms.get(String(req.params.id));
  if (!room) return res.status(404).json({ error: "Room not found." });
  const username = cleanName(req.body.username);
  const messageText = String(req.body.text || "").trim();
  if (!messageText || messageText.length > 1000) return res.status(400).json({ error: "Message must be between 1 and 1000 characters." });
  const message = { username, text: messageText, createdAt: nowIso() };
  room.messages.push(message);
  if (room.messages.length > 100) room.messages.splice(0, room.messages.length - 100);
  io.to("room:" + room.id).emit("message", message);
  res.status(201).json({ message, messages: room.messages.slice(-60) });
});
app.get("/api/leaderboard", (_req, res) => {
  const totals = new Map();
  scores.forEach(item => {
    const old = totals.get(item.username) || { username: item.username, score: 0 };
    old.score += item.score;
    totals.set(item.username, old);
  });
  res.json({ leaders: [...totals.values()].sort((a, b) => b.score - a.score).slice(0, 25) });
});
app.post("/api/scores", (req, res) => {
  const username = cleanName(req.body.username || req.headers["x-player-name"]);
  const gameId = String(req.body.gameId || "");
  const score = Number(req.body.score);
  if (!games.some(game => game.id === gameId) || !Number.isSafeInteger(score) || score < 0 || score > 100000000) {
    return res.status(400).json({ error: "Invalid score." });
  }
  scores.push({ username, gameId, score, createdAt: nowIso() });
  res.json({ ok: true });
});

async function cloudflareAI(kind, req, res) {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) {
    return res.status(503).json({ error: "This Sammu AI feature is not configured yet." });
  }
  const prompt = String(req.body.prompt || req.body.message || "").trim();
  const max = kind === "chat" ? 1500 : 500;
  if (!prompt || prompt.length > max) return res.status(400).json({ error: "Please check the prompt length." });
  try {
    const model = kind === "chat"
      ? (process.env.CF_CHAT_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast")
      : (process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell");
    const url = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify(kind === "chat" ? { messages: [
        { role: "system", content: "You are Sammu AI, a friendly, teen-safe assistant. Be helpful, concise and welcoming. Do not provide instructions for dangerous activities, wrongdoing, sexual content, or sharing private secrets. You can speak English or casual Hinglish." },
        { role: "user", content: prompt }
      ] } : { prompt })
    });
    if (!response.ok) throw new Error("Cloudflare AI returned " + response.status);
    if (kind === "chat") {
      const data = await response.json();
      const reply = data.result && (data.result.response || data.result.text);
      if (!reply) throw new Error("No AI text returned");
      return res.json({ reply });
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 8 * 1024 * 1024) throw new Error("Invalid image response");
    return res.json({ image: "data:image/png;base64," + buffer.toString("base64") });
  } catch (error) {
    console.error("Cloudflare AI:", error.message);
    return res.status(502).json({ error: "Sammu AI could not complete that request. Try again soon." });
  }
}
app.post("/api/ai/chat", (req, res) => cloudflareAI("chat", req, res));
app.post("/api/ai/image", (req, res) => cloudflareAI("image", req, res));

io.on("connection", socket => {
  socket.data.username = cleanName(socket.handshake.auth && socket.handshake.auth.guestName);
  socket.on("joinRoom", (roomId, callback) => {
    const room = rooms.get(String(roomId || ""));
    if (!room) return callback && callback({ error: "This room is unavailable." });
    const previous = [...socket.rooms].find(value => value.startsWith("room:"));
    if (previous) {
      socket.leave(previous);
      io.to(previous).emit("roomPresence", { count: io.sockets.adapter.rooms.get(previous)?.size || 0 });
    }
    const key = "room:" + room.id;
    socket.join(key);
    if (typeof callback === "function") callback({ ok: true, messages: room.messages.slice(-50) });
    io.to(key).emit("roomPresence", { count: io.sockets.adapter.rooms.get(key)?.size || 0 });
  });
  let lastMessageAt = 0;
  let lastAiAt = 0;
  socket.on("chatMessage", async payload => {
    const now = Date.now();
    if (now - lastMessageAt < 650) return socket.emit("chatError", "Slow down a little.");
    lastMessageAt = now;
    const roomKey = [...socket.rooms].find(value => value.startsWith("room:"));
    const room = roomKey && rooms.get(roomKey.slice(5));
    const messageText = String(payload && payload.text || "").trim();
    if (!room || !messageText || messageText.length > 1000) return;

    const aiMatch = messageText.match(/^(?:@sammu\b|\/ai\b)\s*/i);
    const message = { username: socket.data.username, text: messageText, createdAt: nowIso() };
    room.messages.push(message);
    if (room.messages.length > 100) room.messages.splice(0, room.messages.length - 100);
    io.to(roomKey).emit("message", message);
    if (!aiMatch) return;

    const prompt = messageText.slice(aiMatch[0].length).trim();
    if (!prompt) return socket.emit("chatError", "Add a question after @Sammu.");
    if (Date.now() - lastAiAt < 5000) return socket.emit("chatError", "Give Sammu AI a few seconds before asking again.");
    lastAiAt = Date.now();
    if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) {
      const offline = { username: "Sammu AI", text: "I'm not connected yet. The server admin needs to configure the AI service.", createdAt: nowIso(), isBot: true };
      room.messages.push(offline);
      io.to(roomKey).emit("message", offline);
      return;
    }
    try {
      const history = room.messages.slice(-13).map(item => ({
        role: item.isBot ? "assistant" : "user",
        content: item.isBot ? item.text : item.username + ": " + item.text
      }));
      const model = process.env.CF_CHAT_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
      const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + process.env.CF_ACCOUNT_ID + "/ai/run/" + model;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: "Bearer " + process.env.CF_API_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [
          { role: "system", content: "You are Sammu AI, a friendly assistant inside a shared multiplayer game chat. Reply naturally and concisely, use recent room conversation context, and help players interact. Keep replies teen-safe: no dangerous instructions, wrongdoing, sexual content, or requests for private information. You can speak English or casual Hinglish. Everyone in the room can see your reply." },
          ...history,
          { role: "user", content: "Reply to " + socket.data.username + "'s request: " + prompt }
        ] }),
        signal: AbortSignal.timeout(25000)
      });
      if (!response.ok) throw new Error("AI provider returned " + response.status);
      const data = await response.json();
      const reply = String(data.result && (data.result.response || data.result.text) || "").trim();
      if (!reply) throw new Error("Empty AI response");
      const botMessage = { username: "Sammu AI", text: reply.slice(0, 1800), createdAt: nowIso(), isBot: true };
      room.messages.push(botMessage);
      if (room.messages.length > 100) room.messages.splice(0, room.messages.length - 100);
      io.to(roomKey).emit("message", botMessage);
    } catch (error) {
      console.error("Sammu AI chat:", error.message);
      io.to(roomKey).emit("chatError", "Sammu AI couldn't reply right now. Try again in a moment.");
    }
  });
  socket.on("disconnect", () => {
    for (const roomKey of socket.rooms) {
      if (roomKey.startsWith("room:")) {
        io.to(roomKey).emit("roomPresence", { count: io.sockets.adapter.rooms.get(roomKey)?.size || 0 });
      }
    }
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((err, _req, res, _next) => {
  console.error("Request failed:", err.message);
  if (!res.headersSent) res.status(500).json({ error: "Something went wrong. Please try again." });
});
server.listen(PORT, "0.0.0.0", () => console.log("SAMMUVERSE listening on http://0.0.0.0:" + PORT));
