(() => {
  "use strict";
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const state = { user: null, guest: true, authMode: "register", rooms: [], socket: null, activeRoom: null, googleCredential: null };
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
  function closeModal(id) { $("#" + id).classList.remove("open"); }
  function avatarNode(user, cls = "avatar") {
    const el = document.createElement("span"); el.className = cls; el.textContent = (user.username || "G").slice(0, 1).toUpperCase();
    if (user.avatarUrl) { el.style.backgroundImage = "url('" + user.avatarUrl.replace(/'/g, "%27") + "')"; el.style.backgroundSize = "cover"; el.textContent = ""; }
    else el.style.background = avatarColors[user.avatar] || avatarColors.violet;
    return el;
  }
  function setUser(user) {
    state.user = user || null; state.guest = !user;
    const name = user ? user.username : "Guest explorer";
    $("#miniName").textContent = name; $("#miniStatus").textContent = user ? "Level " + user.level + " explorer" : "Browsing as guest";
    $("#miniAvatar").replaceWith(avatarNode(user || { username: "G" }, "avatar avatar-small"));
    $("#miniAvatar").id = "miniAvatar";
    $("#topAvatar").textContent = name.slice(0, 1).toUpperCase();
    if (user && user.avatarUrl) { $("#topAvatar").style.backgroundImage = "url('" + user.avatarUrl + "')"; $("#topAvatar").style.backgroundSize = "cover"; }
    else { $("#topAvatar").style.backgroundImage = ""; $("#topAvatar").style.background = avatarColors[user?.avatar] || avatarColors.violet; }
    $("#authOpen").textContent = user ? "Sign out" : "Sign in";
    $("#profileName").textContent = name; $("#profileHandle").textContent = "@" + (user ? user.username : "guest");
    $("#profileBio").textContent = user?.bio || (user ? "An explorer in the Sammu Universe." : "A new explorer in the Sammu Universe.");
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
    else { $("#friendsList").textContent = "Sign in to see your friends."; $("#friendRequests").textContent = "Sign in to manage friend requests."; }
  }
  function connectSocket() {
    if (!window.io) return;
    state.socket = io({ auth: { guestName: state.user?.username || "Guest explorer" } });
    state.socket.on("connect", () => { $("#connectionText").textContent = "Universe connected"; });
    state.socket.on("disconnect", () => { $("#connectionText").textContent = "Reconnecting"; });
    state.socket.on("connect_error", () => { $("#connectionText").textContent = "Connection issue"; });
    state.socket.on("message", message => { if (state.activeRoom) appendRoomMessage(message); });
    state.socket.on("roomPresence", data => { $("#chatRoomCount").textContent = data.count + " ONLINE"; });
    state.socket.on("chatError", message => toast(message, true));
    state.socket.on("notification", () => { if (state.user) loadNotifications(); });
  }
  function showPage(page) {
    $$(".page").forEach(el => el.classList.toggle("active", el.id === "page-" + page));
    $$(".nav-link").forEach(el => el.classList.toggle("active", el.dataset.page === page));
    $("#pageTitle").textContent = ({ home: "Home", servers: "Servers", games: "Game World", friends: "Friends", leaderboard: "Leaderboards", notifications: "Notifications", ai: "Sammu AI", profile: "My Profile", admin: "Admin Hub" })[page] || "Home";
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
  $("#authOpen").addEventListener("click", async () => {
    if (state.user) {
      try { await api("/api/auth/logout", { method: "POST" }); setUser(null); toast("Signed out. See you next time!"); }
      catch (e) { toast(e.message, true); }
    } else { setAuthMode("register"); openModal("authModal"); }
  });
  $("#guestRegisterBtn").addEventListener("click", () => { setAuthMode("register"); openModal("authModal"); });
  $("#continueGuest").addEventListener("click", () => { closeModal("authModal"); setUser(null); toast("Welcome to the universe, explorer."); });
  function setAuthMode(mode) {
    state.authMode = mode;
    $$(".auth-tabs button").forEach(b => b.classList.toggle("selected", b.dataset.authTab === mode));
    $("#authTitle").innerHTML = mode === "register" ? 'Create your <span>Sammu ID.</span>' : 'Welcome <span>back.</span>';
    $("#authSubtitle").textContent = mode === "register" ? "One username. Your own corner of the universe." : "Your universe is waiting.";
    $("#emailField").hidden = mode !== "register";
    $("#authPassword").autocomplete = mode === "register" ? "new-password" : "current-password";
    $("#authPassword").minLength = mode === "register" ? 10 : 1;
    $("#authSubmit").textContent = mode === "register" ? "Create my account ↗" : "Sign in ↗";
  }
  $$(".auth-tabs button").forEach(b => b.addEventListener("click", () => setAuthMode(b.dataset.authTab)));
  $("#authForm").addEventListener("submit", async e => {
    e.preventDefault();
    const mode = state.authMode;
    try {
      const data = await api("/api/auth/" + mode, { method: "POST", body: JSON.stringify({ username: $("#authUsername").value, password: $("#authPassword").value, email: $("#authEmail").value }) });
      setUser(data.user); closeModal("authModal"); toast(mode === "register" ? "Your Sammu ID is ready!" : "Welcome back, " + data.user.username + "!");
      $("#authForm").reset();
    } catch (err) { toast(err.message, true); }
  });
  $("#googleButton").textContent = "Google sign-in is optional and can be enabled by the site admin.";
  async function initGoogle() {
    try {
      const status = await api("/api/status");
      if (!status.googleEnabled || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({ client_id: status.googleClientId, callback: async response => {
        state.googleCredential = response.credential;
        await googleLogin(response.credential, "");
      }});
      window.google.accounts.id.renderButton($("#googleButton"), { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", width: 280 });
    } catch {}
  }
  async function googleLogin(credential, username) {
    try {
      const data = await api("/api/auth/google", { method: "POST", body: JSON.stringify({ credential, username }) });
      setUser(data.user); closeModal("authModal"); toast("Google sign-in complete. Welcome!");
    } catch (e) {
      if (e.message.includes("Choose your permanent") || e.message.includes("username is unavailable")) {
        const chosen = window.prompt("Choose your permanent Sammu username (3–20 letters, numbers or underscores):");
        if (chosen) await googleLogin(credential, chosen);
        else toast("Choose a Sammu username to finish registration.", true);
      } else toast(e.message, true);
    }
  }

  async function loadRooms() {
    try {
      const data = await api("/api/rooms"); state.rooms = data.rooms;
      $("#serverTotal").textContent = data.rooms.length + " PUBLIC SERVERS";
      renderRooms(data.rooms, $("#serverGrid")); renderRooms(data.rooms.slice(0, 3), $("#homeServers"));
    } catch (e) { toast(e.message, true); }
  }
  function renderRooms(rooms, target) {
    target.replaceChildren();
    if (!rooms.length) { target.innerHTML = '<div class="empty-state">No servers found yet. Create the first one!</div>'; return; }
    rooms.forEach(room => {
      const card = document.createElement("div"); card.className = "server-card";
      const icon = document.createElement("div"); icon.className = "server-icon"; icon.textContent = room.icon || "◈";
      const info = document.createElement("div"); info.className = "server-info";
      const title = document.createElement("b"); title.textContent = room.name;
      const desc = document.createElement("p"); desc.textContent = room.description || "A place to connect.";
      const meta = document.createElement("span"); meta.className = "server-meta"; meta.textContent = (room.members || 0) + " online · Public";
      info.append(title, desc, meta);
      const join = document.createElement("button"); join.className = "btn btn-outline btn-small"; join.textContent = "Join";
      join.addEventListener("click", () => joinRoom(room));
      card.append(icon, info, join); target.append(card);
    });
  }
  $("#serverSearch").addEventListener("input", () => renderRooms(state.rooms.filter(r => (r.name + " " + r.description).toLowerCase().includes($("#serverSearch").value.toLowerCase())), $("#serverGrid")));
  $("#createRoomBtn").addEventListener("click", () => {
    if (!state.user) { toast("Create a Sammu ID to start your own server."); openModal("authModal"); return; }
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
    if (!state.socket?.connected) { toast("Connecting to the universe. Try again in a moment.", true); return; }
    state.activeRoom = room;
    $("#chatRoomName").textContent = room.name; $("#chatRoomDescription").textContent = room.description || "";
    $("#roomChatLog").replaceChildren(); openModal("chatModal");
    state.socket.emit("joinRoom", room.id, result => {
      if (result?.error) { toast(result.error, true); closeModal("chatModal"); return; }
      (result.messages || []).forEach(appendRoomMessage);
    });
  }
  function appendRoomMessage(message) {
    const row = document.createElement("div"); row.className = "room-line";
    const name = document.createElement("b"); name.textContent = message.username;
    const text = document.createElement("span"); text.textContent = message.text;
    const time = document.createElement("small"); time.textContent = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    row.append(name, text, time); $("#roomChatLog").append(row); $("#roomChatLog").scrollTop = $("#roomChatLog").scrollHeight;
  }
  $("#roomChatForm").addEventListener("submit", e => {
    e.preventDefault(); const text = $("#roomChatInput").value.trim(); if (!text || !state.socket) return;
    state.socket.emit("chatMessage", { text }); $("#roomChatInput").value = "";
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
  $("#aiForm").addEventListener("submit", async e => {
    e.preventDefault(); const prompt = $("#aiInput").value.trim(); if (!prompt) return;
    if (!state.user) { toast("Sign in to use Sammu AI."); openModal("authModal"); return; }
    addAiMessage(prompt, "user"); $("#aiInput").value = "";
    const pending = addAiMessage("Thinking...", "");
    try { const data = await api("/api/ai/chat", { method: "POST", body: JSON.stringify({ message: prompt }) }); pending.textContent = data.reply; }
    catch (err) { pending.textContent = err.message; pending.style.borderColor = "#e9828a88"; }
  });
  function addAiMessage(text, kind) {
    const node = document.createElement("div"); node.className = "ai-message" + (kind ? " " + kind : ""); node.textContent = text;
    $("#aiMessages").append(node); $("#aiMessages").scrollTop = $("#aiMessages").scrollHeight; return node;
  }
  $("#aiImageForm").addEventListener("submit", async e => {
    e.preventDefault();
    const prompt = $("#aiImagePrompt").value.trim();
    if (!prompt) return;
    if (!state.user) { toast("Sign in to generate images."); openModal("authModal"); return; }
    $("#aiImagePrompt").value = "";
    const pending = addAiMessage("Creating your image...", "");
    try {
      const data = await api("/api/ai/image", { method: "POST", body: JSON.stringify({ prompt }) });
      pending.textContent = "";
      const image = document.createElement("img");
      image.src = data.image; image.alt = "AI-generated image"; image.style.cssText = "display:block;max-width:100%;border-radius:10px;margin-top:6px";
      pending.append(image);
    } catch (err) { pending.textContent = err.message; pending.style.borderColor = "#e9828a88"; }
  });
  $$(".prompt-chips button").forEach(button => button.addEventListener("click", () => { $("#aiInput").value = button.textContent; $("#aiForm").requestSubmit(); }));

  async function init() {
    try {
      const status = await api("/api/status");
      $("#statPlayers").textContent = "—"; $("#statRooms").textContent = "—";
      if (status.database) { const rooms = await api("/api/rooms"); $("#statRooms").textContent = rooms.rooms.length; state.rooms = rooms.rooms; renderRooms(state.rooms.slice(0, 3), $("#homeServers")); }
      await initGoogle();
    } catch {}
    try { const data = await api("/api/me"); setUser(data.user); }
    catch { setUser(null); }
    if (!state.rooms.length) loadRooms();
  }
  init();
})();