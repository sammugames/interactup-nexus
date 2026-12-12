(() => {
  "use strict";
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const state = { user: null, guest: true, guestName: "Explorer", rooms: [], socket: null, activeRoom: null, roomMessageCount: 0, roomPollTimer: null };
  const avatarColors = { violet: "linear-gradient(140deg,#a78bfa,#4b54b7)", blue: "linear-gradient(140deg,#70c5ff,#3157a7)", pink: "linear-gradient(140deg,#ff9bd2,#8147ad)", green: "linear-gradient(140deg,#6ee7b7,#287a75)", orange: "linear-gradient(140deg,#ffc078,#bd563b)" };
  async function api(url, options = {}) {
    const config = { credentials: "same-origin", ...options, headers: { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(options.headers || {}) } };
    const response = await fetch(url, config);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  function toast(message, error = false) {
    const node = document.createElement("div"); node.className = "toast" + (error ? " error" : ""); node.textContent = message;
    $("#toastRegion").append(node); setTimeout(() => node.remove(), 3600);
  }
  function openModal(id) { $("#" + id).classList.add("open"); }
  function closeModal(id) {
    $("#" + id).classList.remove("open");
    if (id === "chatModal") {
      state.activeRoom = null;
      if (state.roomPollTimer) clearInterval(state.roomPollTimer);
      state.roomPollTimer = null;
    }
  }
  function avatarNode(user, cls = "avatar") {
    const el = document.createElement("span"); el.className = cls; el.textContent = (user.username || "G").slice(0, 1).toUpperCase();
    if (user.avatarUrl) { el.style.backgroundImage = "url('" + user.avatarUrl.replace(/'/g, "%27") + "')"; el.style.backgroundSize = "cover"; el.textContent = ""; }
    else el.style.background = avatarColors[user.avatar] || avatarColors.violet;
    return el;
  }
  function setUser(user) {
    state.user = user || null; state.guest = !user;
    const name = user ? user.username : state.guestName;
    $("#miniName").textContent = name; $("#miniStatus").textContent = user ? "Level " + user.level + " explorer" : "Browsing as guest";
    $("#miniAvatar").replaceWith(avatarNode(user || { username: "G" }, "avatar avatar-small"));
    $("#miniAvatar").id = "miniAvatar";
    $("#topAvatar").textContent = name.slice(0, 1).toUpperCase();
    if (user && user.avatarUrl) { $("#topAvatar").style.backgroundImage = "url('" + user.avatarUrl + "')"; $("#topAvatar").style.backgroundSize = "cover"; }
    else { $("#topAvatar").style.backgroundImage = ""; $("#topAvatar").style.background = avatarColors[user?.avatar] || avatarColors.violet; }
    $("#authOpen").textContent = "Change name";
    $("#profileName").textContent = name; $("#profileHandle").textContent = "@" + (user ? user.username : state.guestName);
    $("#profileBio").textContent = user?.bio || (user ? "An explorer in the Sammu Universe." : "Playing as " + state.guestName + ".");
    $("#profileLevel").textContent = user ? "LEVEL " + user.level + " · " + user.xp + " XP" : "GUEST EXPLORER";
    $("#profileAvatar").textContent = name.slice(0, 1).toUpperCase();
    $("#profileAvatar").style.background = avatarColors[user?.avatar] || avatarColors.violet;
    if (user?.avatarUrl) { $("#profileAvatar").style.backgroundImage = "url('" + user.avatarUrl + "')"; $("#profileAvatar").style.backgroundSize = "cover"; $("#profileAvatar").textContent = ""; }
    $("#profileEdit").hidden = !user; $("#profileGuest").hidden = !!user;
    $("#editUsername").value = user?.username || "";
    $("#editBio").value = user?.bio || "";
    $("#editAvatar").value = user?.avatar || "violet";
    if (state.socket) state.socket.disconnect();
    connectSocket();
    if (user) { loadFriends(); loadNotifications(); if (user.role === "admin" || user.role === "moderator") { const n = document.createElement("button"); n.className = "nav-link"; n.dataset.page = "admin"; n.innerHTML = "<span>⚙</span> Admin hub"; if (!$('[data-page="admin"]')) $(".main-nav").append(n); } }
    else { $("#friendsList").textContent = "Friends are unavailable without accounts."; $("#friendRequests").textContent = "You are playing in username-only mode."; }
  }
  function connectSocket() {
    if (!window.io) { $("#connectionText").textContent = "Chat unavailable"; return; }
    if (state.socket) state.socket.disconnect();
    state.socket = io({
      auth: { guestName: state.user?.username || state.guestName },
      reconnection: true, reconnectionAttempts: Infinity,
      reconnectionDelay: 700, reconnectionDelayMax: 5000,
      timeout: 20000, transports: ["polling", "websocket"], upgrade: true
    });
    state.socket.on("connect", () => { $("#connectionText").textContent = "Universe connected"; });
    state.socket.on("disconnect", reason => { $("#connectionText").textContent = "Reconnecting"; if (reason === "io server disconnect") state.socket.connect(); });
    state.socket.on("connect_error", error => { $("#connectionText").textContent = "Chat reconnecting"; console.warn("SAMMUVERSE socket connection:", error.message); });
    state.socket.on("message", message => { if (state.activeRoom) appendRoomMessage(message); });
    state.socket.on("roomPresence", data => { $("#chatRoomCount").textContent = data.count + " ONLINE"; });
    state.socket.on("chatError", message => toast(message, true));
    state.socket.on("notification", () => { if (state.user) loadNotifications(); });
  }
  function waitForSocket(timeout = 12000) {
    if (state.socket?.connected) return Promise.resolve(true);
    if (!state.socket) return Promise.resolve(false);
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (settled) return; settled = true; clearTimeout(timer); state.socket?.off("connect", onConnect); resolve(value); };
      const onConnect = () => finish(true);
      const timer = setTimeout(() => finish(false), timeout);
      state.socket.once("connect", onConnect);
      state.socket.connect();
    });
  }
  function showPage(page) {
    $$(".page").forEach(el => el.classList.toggle("active", el.id === "page-" + page));
    $$(".nav-link").forEach(el => el.classList.toggle("active", el.dataset.page === page));
    $("#pageTitle").textContent = ({ home: "Home", servers: "Servers", games: "Game World", friends: "Friends", leaderboard: "Leaderboards", notifications: "Notifications", profile: "My Profile", avatar: "Avatar Studio", admin: "Admin Hub" })[page] || "Home";
    $("#sidebar").classList.remove("open");
    if (page === "servers") loadRooms();
    if (page === "games") loadGames();
    if (page === "leaderboard") loadLeaderboard();
    if (page === "friends") loadFriends();
    if (page === "notifications") loadNotifications();
    if (page === "admin") loadAdmin();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  document.addEventListener("click", e => {
    const nav = e.target.closest("[data-page]");
    if (nav) { e.preventDefault(); showPage(nav.dataset.page); }
    const closer = e.target.closest("[data-close]");
    if (closer) closeModal(closer.dataset.close);
  });
  $("#mobileMenu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  $("#authOpen").addEventListener("click", () => {
    $("#authUsername").value = state.guestName;
    openModal("authModal");
    $("#authUsername").focus();
  });
  $("#guestRegisterBtn").addEventListener("click", () => {
    $("#authUsername").value = state.guestName;
    openModal("authModal");
  });
  $("#authForm").addEventListener("submit", e => {
    e.preventDefault();
    const username = $("#authUsername").value.trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
      toast("Use 3–20 letters, numbers or underscores.", true);
      return;
    }
    state.guestName = username;
    try { localStorage.setItem("sammu-guest-name", username); } catch {}
    closeModal("authModal");
    setUser(null);
    toast("Welcome, " + username + "! You're in. ✨");
  });
  async function loadRooms() {
    try {
      const data = await api("/api/rooms"); state.rooms = data.rooms;
      $("#serverTotal").textContent = data.rooms.length + " PUBLIC SERVERS";
      renderRooms(data.rooms, $("#serverGrid")); renderRooms(data.rooms.slice(0, 3), $("#homeServers"));
    } catch (e) { toast(e.message, true); }
  }
  function renderRooms(rooms, target) {
    target.replaceChildren();
    if (!rooms.length) { target.innerHTML = '<div class="empty-state">No servers match that search.</div>'; return; }
    rooms.forEach((room, index) => {
      const card = document.createElement("article"); card.className = "server-card server-world-card"; card.dataset.world = String(index % 8);
      const art = document.createElement("div"); art.className = "server-world-art";
      const orb = document.createElement("span"); orb.className = "server-world-orb"; orb.textContent = room.icon || "◈";
      const tag = document.createElement("small"); tag.textContent = "SAMMUVERSE WORLD";
      art.append(orb, tag);
      const info = document.createElement("div"); info.className = "server-info";
      const title = document.createElement("b"); title.textContent = room.name;
      const desc = document.createElement("p"); desc.textContent = room.description || "A place to connect.";
      const meta = document.createElement("span"); meta.className = "server-meta";
      const live = document.createElement("i"); live.className = "live-dot";
      meta.append(live, document.createTextNode(" " + (room.members || 0) + " online · Public"));
      info.append(title, desc);
      const footer = document.createElement("div"); footer.className = "server-world-footer";
      const join = document.createElement("button"); join.className = "btn btn-outline btn-small"; join.textContent = "Enter world ↗";
      join.addEventListener("click", () => joinRoom(room));
      footer.append(meta.cloneNode(true), join);
      card.append(art, info, footer); target.append(card);
    });
  }
  $("#serverSearch").addEventListener("input", () => renderRooms(state.rooms.filter(r => (r.name + " " + r.description).toLowerCase().includes($("#serverSearch").value.toLowerCase())), $("#serverGrid")));
  $("#createRoomBtn").addEventListener("click", () => {
    
    openModal("roomModal");
  });
  $("#roomForm").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await api("/api/rooms", { method: "POST", body: JSON.stringify({ name: $("#roomName").value, description: $("#roomDescription").value, visibility: $("#roomVisibility").value }) });
      closeModal("roomModal"); $("#roomForm").reset(); await loadRooms(); toast("Your server has been created!");
    } catch (err) { toast(err.message, true); }
  });
  async function joinRoom(room) {
    const joinButton = [...document.querySelectorAll(".server-world-card .btn")].find(button => button.textContent.includes("Enter world"));
    if (joinButton) { joinButton.disabled = true; joinButton.textContent = "Entering…"; }
    try {
      // HTTP entry keeps rooms usable even when a reverse proxy blocks WebSockets.
      const data = await api("/api/rooms/" + encodeURIComponent(room.id) + "/messages");
      state.activeRoom = room;
      state.roomMessageCount = (data.messages || []).length;
      if (state.roomPollTimer) clearInterval(state.roomPollTimer);
      $("#chatRoomName").textContent = room.name;
      $("#chatRoomDescription").textContent = room.description || "";
      $("#roomChatLog").replaceChildren();
      (data.messages || []).forEach(appendRoomMessage);
      openModal("chatModal");
      state.roomPollTimer = setInterval(pollRoomMessages, 1800);
    } catch (error) {
      toast("Couldn't open this server: " + error.message, true);
    } finally {
      if (joinButton) { joinButton.disabled = false; joinButton.textContent = "Enter world ↗"; }
    }
  }
  async function pollRoomMessages() {
    if (!state.activeRoom) return;
    try {
      const data = await api("/api/rooms/" + encodeURIComponent(state.activeRoom.id) + "/messages");
      const messages = data.messages || [];
      if (messages.length < state.roomMessageCount) state.roomMessageCount = 0;
      messages.slice(state.roomMessageCount).forEach(appendRoomMessage);
      state.roomMessageCount = messages.length;
    } catch (error) {
      console.warn("SAMMUVERSE chat refresh:", error.message);
    }
  }
  function appendRoomMessage(message) {
    const row = document.createElement("div"); row.className = "room-line" + (message.isBot ? " ai-bot" : "");
    const name = document.createElement("b"); name.textContent = message.username;
    const text = document.createElement("span"); text.textContent = message.text;
    const time = document.createElement("small"); time.textContent = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    row.append(name, text, time); $("#roomChatLog").append(row); $("#roomChatLog").scrollTop = $("#roomChatLog").scrollHeight;
  }
  $("#roomChatForm").addEventListener("submit", async e => {
    e.preventDefault();
    const input = $("#roomChatInput");
    const text = input.value.trim();
    if (!text || !state.activeRoom) return;
    const send = $('#roomChatForm button[type="submit"]');
    send.disabled = true;
    try {
      const data = await api("/api/rooms/" + encodeURIComponent(state.activeRoom.id) + "/messages", {
        method: "POST",
        body: JSON.stringify({ username: state.user?.username || state.guestName, text })
      });
      input.value = "";
      if (data.message) {
        appendRoomMessage(data.message);
        state.roomMessageCount = Math.min(60, state.roomMessageCount + 1);
      }
    } catch (error) { toast(error.message, true); }
    finally { send.disabled = false; input.focus(); }
  });

  async function loadGames() {
    try {
      const data = await api("/api/games"); $("#gameGrid").replaceChildren();
      data.games.forEach(game => {
        const card = document.createElement("div"); card.className = "game-card";
        const art = document.createElement("div"); art.className = "game-art"; art.textContent = game.icon;
        const title = document.createElement("h3"); title.textContent = game.name;
        const desc = document.createElement("p"); desc.textContent = game.description;
        const tag = document.createElement("span"); tag.className = "pill"; tag.textContent = game.status.toUpperCase();
        card.append(art, title, desc, tag);
        if (game.id === "cosmic-click") {
          const play = document.createElement("button"); play.className = "btn btn-primary btn-small"; play.textContent = "Play now ↗";
          play.addEventListener("click", () => { resetCosmic(); openModal("gameModal"); });
          card.append(play);
        }
        $("#gameGrid").append(card);
      });
    } catch (e) { toast(e.message, true); }
  }
  let cosmicTimer = null, cosmicStartAt = 0, cosmicClicks = 0;
  function resetCosmic() {
    if (cosmicTimer) clearInterval(cosmicTimer);
    cosmicTimer = null; cosmicClicks = 0; cosmicStartAt = 0;
    $("#cosmicTime").textContent = "10.0s"; $("#cosmicScore").textContent = "0";
    $("#cosmicStart").disabled = false; $("#cosmicClick").disabled = true;
    $("#cosmicResult").textContent = "Ready when you are, explorer.";
  }
  function startCosmic() {
    resetCosmic(); cosmicStartAt = Date.now();
    $("#cosmicStart").disabled = true; $("#cosmicClick").disabled = false;
    $("#cosmicResult").textContent = "GO GO GO!";
    cosmicTimer = setInterval(() => {
      const left = Math.max(0, 10000 - (Date.now() - cosmicStartAt));
      $("#cosmicTime").textContent = (left / 1000).toFixed(1) + "s";
      if (!left) {
        clearInterval(cosmicTimer); cosmicTimer = null; $("#cosmicClick").disabled = true;
        $("#cosmicResult").textContent = "You scored " + cosmicClicks + " clicks! Your score is saved on this device.";
        try { const best = Math.max(Number(localStorage.getItem("sammu-cosmic-best") || 0), cosmicClicks); localStorage.setItem("sammu-cosmic-best", String(best)); $("#cosmicResult").textContent += " Personal best: " + best + "."; } catch {}
      }
    }, 80);
  }
  $("#cosmicStart").addEventListener("click", startCosmic);
  $("#cosmicClick").addEventListener("click", () => {
    if (!cosmicStartAt || Date.now() - cosmicStartAt >= 10000) return;
    cosmicClicks++; $("#cosmicScore").textContent = String(cosmicClicks);
  });
  async function loadLeaderboard() {
    try {
      const data = await api("/api/leaderboard"); const target = $("#leaderboardList"); target.replaceChildren();
      if (!data.leaders.length) { target.textContent = "The hall of fame is waiting for its first scores."; return; }
      data.leaders.forEach((user, i) => {
        const row = document.createElement("div"); row.className = "leader-row";
        const rank = document.createElement("span"); rank.className = "leader-rank"; rank.textContent = "#" + (i + 1);
        const name = document.createElement("b"); name.textContent = user.username;
        const score = document.createElement("span"); score.className = "leader-score"; score.textContent = Number(user.score).toLocaleString() + " pts";
        row.append(rank, name, score); target.append(row);
      });
    } catch (e) { toast(e.message, true); }
  }
  async function loadFriends() {
    if (!state.user) return;
    try {
      const data = await api("/api/friends");
      const friends = $("#friendsList"); friends.replaceChildren();
      if (!data.friends.length) friends.textContent = "No friends yet. Search for someone to connect.";
      data.friends.forEach(user => { const row = document.createElement("div"); row.className = "friend-row"; row.append(avatarNode(user), document.createTextNode(user.username)); friends.append(row); });
      const requests = $("#friendRequests"); requests.replaceChildren();
      if (!data.requests.length) requests.textContent = "No pending friend requests.";
      data.requests.forEach(user => {
        const row = document.createElement("div"); row.className = "friend-row"; row.append(avatarNode(user), document.createTextNode(user.username));
        const accept = document.createElement("button"); accept.className = "btn btn-primary btn-small"; accept.textContent = "Accept";
        accept.addEventListener("click", async () => { try { await api("/api/friends/accept", { method: "POST", body: JSON.stringify({ userId: user.id }) }); loadFriends(); toast("Friend request accepted."); } catch (e) { toast(e.message, true); } });
        row.append(accept); requests.append(row);
      });
    } catch (e) { if (e.message !== "Sign in required.") toast(e.message, true); }
  }
  $("#friendSearchBtn").addEventListener("click", async () => {
    if (!state.user) { openModal("authModal"); return; }
    try {
      const data = await api("/api/users/search?username=" + encodeURIComponent($("#friendSearch").value));
      const target = $("#friendResults"); target.replaceChildren();
      if (!data.users.length) { target.textContent = "No matching explorers found."; return; }
      data.users.forEach(user => {
        const row = document.createElement("div"); row.className = "friend-row"; row.append(avatarNode(user), document.createTextNode(user.username));
        const add = document.createElement("button"); add.className = "btn btn-outline btn-small"; add.textContent = "Add friend";
        add.addEventListener("click", async () => { try { await api("/api/friends/request", { method: "POST", body: JSON.stringify({ userId: user.id }) }); add.textContent = "Sent"; add.disabled = true; toast("Friend request sent."); } catch (e) { toast(e.message, true); } });
        row.append(add); target.append(row);
      });
    } catch (e) { toast(e.message, true); }
  });
  async function loadNotifications() {
    if (!state.user) return;
    try {
      const data = await api("/api/notifications"); const target = $("#notificationsList"); target.replaceChildren();
      const unread = data.notifications.filter(n => !n.read).length;
      $("#notifCount").textContent = unread || ""; $("#topNotifDot").style.display = unread ? "block" : "none";
      if (!data.notifications.length) { target.textContent = "You're all caught up."; return; }
      data.notifications.forEach(n => {
        const row = document.createElement("div"); row.className = "notif-row";
        const dot = document.createElement("span"); dot.className = "live-dot"; dot.style.opacity = n.read ? ".2" : "1";
        const content = document.createElement("div"); const title = document.createElement("b"); title.textContent = n.text;
        const date = document.createElement("small"); date.textContent = new Date(n.createdAt).toLocaleString();
        content.append(title, date); row.append(dot, content); target.append(row);
      });
    } catch (e) { if (e.message !== "Sign in required.") toast(e.message, true); }
  }
  $("#readAllBtn").addEventListener("click", async () => { try { await api("/api/notifications/read", { method: "POST" }); loadNotifications(); } catch (e) { toast(e.message, true); } });
  $("#saveProfileBtn").addEventListener("click", async () => {
    try {
      const data = await api("/api/profile", { method: "PATCH", body: JSON.stringify({ bio: $("#editBio").value, avatar: $("#editAvatar").value }) });
      setUser(data.user); toast("Profile updated.");
    } catch (e) { toast(e.message, true); }
  });
  $("#avatarUpload").addEventListener("change", async e => {
    const file = e.target.files[0]; if (!file) return;
    const form = new FormData(); form.append("avatar", file);
    try { const data = await api("/api/profile/avatar", { method: "POST", body: form }); setUser(data.user); toast("Profile picture updated."); }
    catch (err) { toast(err.message, true); }
    e.target.value = "";
  });
  async function loadAdmin() {
    try {
      const data = await api("/api/admin/overview"); const target = $("#adminPanel"); target.replaceChildren();
      [["Users", data.users], ["Servers", data.rooms], ["Reports", data.reports], ["Open reports", data.openReports]].forEach(([label, value]) => {
        const row = document.createElement("div"); row.className = "friend-row"; const name = document.createElement("b"); name.textContent = label; const count = document.createElement("span"); count.className = "leader-score"; count.textContent = value; row.append(name, count); target.append(row);
      });
      const reports = await api("/api/admin/reports");
      reports.reports.forEach(report => { const row = document.createElement("div"); row.className = "notif-row"; row.textContent = report.targetType + " · " + report.reason; target.append(row); });
    } catch (e) { $("#adminPanel").textContent = e.message; }
  }
  const avatarDesign = { suit: "#a78bfa", type: "human", visor: "clear", name: "" };
  function renderAvatarDesign() {
    const preview = $("#characterPreview");
    preview.style.setProperty("--suit", avatarDesign.suit);
    preview.dataset.type = avatarDesign.type;
    preview.dataset.visor = avatarDesign.visor;
    $("#avatarPreviewName").textContent = (avatarDesign.name || state.user?.username || state.guestName || "EXPLORER").toUpperCase();
    $("#suitSwatches .color-swatch").forEach(b => b.classList.toggle("selected", b.dataset.color === avatarDesign.suit));
    $("#avatarTypes .type-choice").forEach(b => b.classList.toggle("selected", b.dataset.type === avatarDesign.type));
    $("#visorChoices .visor-choice").forEach(b => b.classList.toggle("selected", b.dataset.visor === avatarDesign.visor));
  }
  function loadAvatarDesign() {
    try {
      const saved = JSON.parse(localStorage.getItem("sammu-avatar-design") || "null");
      if (saved && typeof saved === "object") Object.assign(avatarDesign, {
        suit: /^#[0-9a-f]{6}$/i.test(saved.suit || "") ? saved.suit : "#a78bfa",
        type: ["human","dino","robot","alien"].includes(saved.type) ? saved.type : "human",
        visor: ["clear","blue","gold"].includes(saved.visor) ? saved.visor : "clear",
        name: String(saved.name || "").slice(0,18)
      });
    } catch {}
    $("#avatarNameInput").value = avatarDesign.name;
    renderAvatarDesign();
  }
  $("#suitSwatches").addEventListener("click", e => {
    const button = e.target.closest("[data-color]"); if (!button) return;
    avatarDesign.suit = button.dataset.color; renderAvatarDesign();
  });
  $("#avatarTypes").addEventListener("click", e => {
    const button = e.target.closest("[data-type]"); if (!button) return;
    avatarDesign.type = button.dataset.type; renderAvatarDesign();
  });
  $("#visorChoices").addEventListener("click", e => {
    const button = e.target.closest("[data-visor]"); if (!button) return;
    avatarDesign.visor = button.dataset.visor; renderAvatarDesign();
  });
  $("#avatarNameInput").addEventListener("input", e => {
    avatarDesign.name = e.target.value.replace(/[^a-zA-Z0-9 _-]/g, "").slice(0,18);
    renderAvatarDesign();
  });
  $("#avatarReset").addEventListener("click", () => {
    Object.assign(avatarDesign, { suit:"#a78bfa", type:"human", visor:"clear", name:"" });
    $("#avatarNameInput").value = ""; renderAvatarDesign();
  });
  $("#saveAvatarBtn").addEventListener("click", () => {
    try {
      localStorage.setItem("sammu-avatar-design", JSON.stringify(avatarDesign));
      $("#avatarSaveNote").textContent = "Explorer look saved on this device. Firebase cloud sync can be added once the web app config is connected.";
      toast("Explorer look saved ✦");
    } catch { toast("Could not save this design on the device.", true); }
  });
  loadAvatarDesign();

  async function init() {
    try {
      const status = await api("/api/status");
      $("#statPlayers").textContent = "—"; $("#statRooms").textContent = "—";
      if (status.database) { const rooms = await api("/api/rooms"); $("#statRooms").textContent = rooms.rooms.length; state.rooms = rooms.rooms; renderRooms(state.rooms.slice(0, 3), $("#homeServers")); }
    } catch {}
    try { state.guestName = localStorage.getItem("sammu-guest-name") || ""; } catch { state.guestName = ""; }
    if (!state.guestName) { state.guestName = "Explorer"; setUser(null); openModal("authModal"); }
    else setUser(null);
    if (!state.rooms.length) loadRooms();
  }
  init();
})();