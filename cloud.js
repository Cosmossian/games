/* That One Drawer: cloud saves for The Arcade.
   Uses the same Supabase project and accounts as the Recipe Box, so one
   sign-in works across thatonedrawer.com.

   A game turns it on with one line, after its own <script>:
     <script src="/games/cloud.js" data-game="crumb-patrol" data-prefix="crumb-" defer></script>

   Every localStorage key starting with data-prefix is the game's save.
   Changes upload a few seconds after they happen. On another browser,
   signing in brings the save down and reloads the game once.
   Without an account (or offline) the game keeps saving in the browser as before. */
(function () {
  if (window.TOD_CLOUD) return;
  var me = document.currentScript;
  var GAME = (me && me.dataset.game) || "";
  var PREFIX = (me && me.dataset.prefix) || "";
  if (!GAME || !PREFIX) return;

  var SB_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
  // Same project as /recipe-box/config.js. The anon key is meant to be public;
  // the table's row rules keep each person's saves private.
  var FALLBACK = {
    supabaseUrl: "https://wpgclwmssnmiidvnekml.supabase.co",
    supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndwZ2Nsd21zc25taWlkdm5la21sIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM1NzE4NDUsImV4cCI6MjEwOTE0Nzg0NX0.o19X9l7zS1bk34DpR3id0gt6mAB42ZZb6olRr8ohzTc"
  };
  var STAMP = "tod-cloud:" + GAME + ":stamp"; // updated_at of the save this browser last matched
  var DIRTY = "tod-cloud:" + GAME + ":dirty"; // "1" when local changes haven't uploaded yet
  var LS = window.localStorage;
  var SP = Storage.prototype, oSet = SP.setItem, oRemove = SP.removeItem;
  function rawSet(k, v) { oSet.call(LS, k, v); }
  function rawRemove(k) { oRemove.call(LS, k); }
  function rawGet(k) { return LS.getItem(k); }
  var readyRes, ready = new Promise(function (r) { readyRes = r; });
  var sb = null, user = null, status = "off", lastSync = 0, timer = 0, busy = false, applying = false, bootAt = Date.now();

  /* ---------- local save ---------- */
  function snapshot() {
    var out = {};
    for (var i = 0; i < LS.length; i++) {
      var k = LS.key(i);
      if (k && k.indexOf(PREFIX) === 0) out[k] = rawGet(k);
    }
    return out;
  }
  function same(a, b) {
    var ka = Object.keys(a || {}).sort(), kb = Object.keys(b || {}).sort();
    if (ka.join("\n") !== kb.join("\n")) return false;
    for (var i = 0; i < ka.length; i++) if (a[ka[i]] !== b[ka[i]]) return false;
    return true;
  }
  function applyLocal(data) {
    applying = true;
    Object.keys(snapshot()).forEach(function (k) { if (!(k in data)) rawRemove(k); });
    Object.keys(data).forEach(function (k) { if (k.indexOf(PREFIX) === 0 && typeof data[k] === "string") rawSet(k, data[k]); });
    applying = false;
  }
  function markDirty() {
    if (applying) return;
    rawSet(DIRTY, "1");
    if (user) { clearTimeout(timer); timer = setTimeout(push, 3000); }
  }
  // Watch the game's own saves without touching the game's code.
  // (Patched on Storage.prototype: assigning localStorage.setItem would just store a key named "setItem".)
  SP.setItem = function (k, v) { oSet.call(this, k, v); if (this === LS && String(k).indexOf(PREFIX) === 0) markDirty(); };
  SP.removeItem = function (k) { oRemove.call(this, k); if (this === LS && String(k).indexOf(PREFIX) === 0) markDirty(); };

  /* ---------- cloud ---------- */
  function load(src) {
    return new Promise(function (ok, bad) {
      var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.appendChild(s);
    });
  }
  function start() {
    var cfgP = window.RECIPE_BOX_CONFIG ? Promise.resolve() : load("/recipe-box/config.js").catch(function () {});
    var libP = window.supabase ? Promise.resolve() : load(SB_JS);
    Promise.all([cfgP, libP]).then(function () {
      var cfg = window.RECIPE_BOX_CONFIG || {};
      if (!cfg.supabaseUrl || /YOUR_/.test(cfg.supabaseUrl + cfg.supabaseAnonKey)) cfg = FALLBACK;
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
      readyRes();
      sb.auth.getSession().then(function (r) { setUser(r.data.session); }).catch(function () { setUser(null); });
      // Supabase runs this inside its auth lock: defer any further calls.
      sb.auth.onAuthStateChange(function (ev, session) {
        if (ev === "INITIAL_SESSION" || ev === "TOKEN_REFRESHED") return;
        setTimeout(function () { setUser(session); }, 0);
      });
    }).catch(function () { status = "offline"; paint(); });
  }
  function setUser(session) {
    var was = user && user.id;
    user = session ? session.user : null;
    if (!user) { status = "out"; paint(); return; }
    if (was !== user.id) pull();
    else paint();
  }
  function pull() {
    if (!sb || !user) return;
    status = "sync"; paint();
    sb.from("game_saves").select("data,updated_at").eq("user_id", user.id).eq("game", GAME).maybeSingle().then(function (r) {
      if (r.error) return fail(r.error);
      var row = r.data, local = snapshot(), stamp = rawGet(STAMP), dirty = rawGet(DIRTY) === "1";
      if (!row) return push();                                     // first time: upload this browser's save
      if (same(row.data, local)) { rawSet(STAMP, row.updated_at); rawRemove(DIRTY); done(row.updated_at); return; }
      if (stamp === row.updated_at) return dirty ? push() : done(row.updated_at); // cloud unchanged since we last matched it
      if (!dirty || !Object.keys(local).length) return useCloud(row); // cloud is newer and this browser has nothing new
      askConflict(row);                                            // both changed: let the player pick
    }, fail);
  }
  function push() {
    if (!sb || !user || busy) return;
    busy = true; clearTimeout(timer); status = "sync"; paint();
    var at = new Date().toISOString();
    sb.from("game_saves").upsert({ user_id: user.id, game: GAME, data: snapshot(), updated_at: at }, { onConflict: "user_id,game" }).then(function (r) {
      busy = false;
      if (r.error) return fail(r.error);
      rawSet(STAMP, at); rawRemove(DIRTY); done(at);
    }, function (e) { busy = false; fail(e); });
  }
  function useCloud(row) {
    applyLocal(row.data); rawSet(STAMP, row.updated_at); rawRemove(DIRTY);
    // Right after the page opens nothing is lost by reloading; later, ask first.
    if (Date.now() - bootAt < 6000) { location.reload(); return; }
    done(row.updated_at);
    banner("Your account has a newer save.", [["Load it", function () { location.reload(); }]]);
  }
  function askConflict(row) {
    status = "conflict"; paint();
    banner("This browser and your account both have progress. Which save do you want?", [
      ["Use account save", function () { useCloudNow(row); }],
      ["Keep this browser's", function () { push(); }]
    ]);
  }
  function useCloudNow(row) { applyLocal(row.data); rawSet(STAMP, row.updated_at); rawRemove(DIRTY); location.reload(); }
  function done(at) { status = "ok"; lastSync = at ? new Date(at).getTime() : Date.now(); paint(); }
  function fail(e) {
    status = "err"; paint();
    if (window.console) console.warn("[cloud save]", e && (e.message || e));
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && user && rawGet(DIRTY) === "1") push();
    if (document.visibilityState === "visible" && user && !busy) pull();
  });

  /* ---------- UI ---------- */
  var css =
    "#todc{position:fixed;right:12px;bottom:12px;z-index:9999;font:600 13px/1.2 Figtree,system-ui,-apple-system,'Segoe UI',sans-serif}" +
    "#todc .pill{display:flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;border:2px solid #F5B400;background:#17201A;color:#FFF8EC;cursor:pointer;box-shadow:0 3px 10px #0004}" +
    "#todc .pill:hover{background:#26322a}#todc .dot{width:8px;height:8px;border-radius:50%;background:#888}" +
    "#todc .ok .dot{background:#4cd964}#todc .sync .dot{background:#F5B400}#todc .err .dot,#todc .conflict .dot{background:#ff5a4e}" +
    "#todc .card{position:absolute;right:0;bottom:44px;width:270px;padding:14px;border-radius:14px;border:3px solid #17201A;background:#FFF8EC;color:#17201A;box-shadow:0 8px 24px #0005}" +
    "#todc h4{margin:0 0 6px;font-size:15px}#todc p{margin:0 0 10px;font-weight:500;color:#3d463f}" +
    "#todc input{width:100%;box-sizing:border-box;margin:0 0 8px;padding:8px 10px;border:2px solid #17201A;border-radius:8px;font:inherit;font-weight:500}" +
    "#todc button{font:inherit;cursor:pointer}#todc .row{display:flex;gap:6px;flex-wrap:wrap}" +
    "#todc .b{padding:7px 12px;border-radius:8px;border:2px solid #17201A;background:#F5B400;color:#17201A}#todc .b.alt{background:#fff}" +
    "#todc .link{border:0;background:none;padding:0;color:#17201A;text-decoration:underline;font-weight:500}" +
    "#todc .msg{min-height:16px;font-size:12px;color:#b3261e;margin:0 0 6px}" +
    "#todcb{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:9999;display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:92vw;padding:10px 14px;border-radius:12px;border:3px solid #17201A;background:#FFF8EC;color:#17201A;font:600 14px Figtree,system-ui,sans-serif;box-shadow:0 6px 20px #0005}" +
    "#todcb button{font:inherit;padding:6px 12px;border-radius:8px;border:2px solid #17201A;background:#F5B400;cursor:pointer}#todcb button+button{background:#fff}";
  var root, open = false, mode = "in";
  function el(h) { var d = document.createElement("div"); d.innerHTML = h; return d.firstChild; }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function ago(t) {
    var s = Math.round((Date.now() - t) / 1000);
    return s < 10 ? "just now" : s < 60 ? s + "s ago" : s < 3600 ? Math.round(s / 60) + " min ago" : new Date(t).toLocaleString();
  }
  function label() {
    return { off: "Cloud save", offline: "Cloud save offline", out: "Sign in to save", sync: "Saving…",
      ok: "Saved to account", err: "Cloud save failed", conflict: "Pick a save" }[status] || "Cloud save";
  }
  function paint() {
    if (!document.body) return;
    if (!root) {
      var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
      root = el('<div id="todc"></div>'); document.body.appendChild(root);
      document.addEventListener("keydown", function (e) { if (open && e.key === "Escape") { open = false; paint(); } });
    }
    var h = '<button class="pill ' + status + '" data-a="toggle" title="Your game progress follows your That One Drawer account"><span class="dot"></span>☁️ ' + label() + "</button>";
    if (open) {
      if (user) {
        h += '<div class="card"><h4>Signed in</h4><p>' + esc(user.email || "") + "</p>" +
          "<p>" + (status === "err" ? "The last save didn't reach your account. It's still saved in this browser and will try again." :
            lastSync ? "Last saved to your account " + ago(lastSync) + "." : "Checking your account…") + "</p>" +
          '<div class="row"><button class="b" data-a="sync">Save now</button><button class="b alt" data-a="out">Sign out</button></div></div>';
      } else {
        h += '<div class="card"><h4>' + (mode === "up" ? "Create an account" : "Sign in") + "</h4>" +
          "<p>Same account as the Recipe Box. Your progress then follows you to any browser.</p>" +
          '<input id="todce" type="email" placeholder="Email" autocomplete="email">' +
          '<input id="todcp" type="password" placeholder="Password" autocomplete="' + (mode === "up" ? "new-password" : "current-password") + '">' +
          '<div class="msg" id="todcm"></div><div class="row"><button class="b" data-a="go">' + (mode === "up" ? "Create account" : "Sign in") + "</button>" +
          '<button class="link" data-a="mode">' + (mode === "up" ? "I have an account" : "Create an account") + "</button></div></div>";
      }
    }
    root.innerHTML = h;
  }
  function submit() {
    var e = document.getElementById("todce").value.trim(), p = document.getElementById("todcp").value, m = document.getElementById("todcm");
    if (!sb) { m.textContent = "Can't reach the save service right now."; return; }
    if (!e || p.length < 6) { m.textContent = "Enter your email and a password of 6+ characters."; return; }
    m.style.color = "#3d463f"; m.textContent = "One moment…";
    var call = mode === "up" ? sb.auth.signUp({ email: e, password: p }) : sb.auth.signInWithPassword({ email: e, password: p });
    call.then(function (r) {
      if (r.error) { m.style.color = ""; m.textContent = r.error.message; return; }
      if (!r.data.session) { m.style.color = ""; m.textContent = "Check your email to confirm, then sign in."; return; }
      open = false; setUser(r.data.session);
    }, function () { m.style.color = ""; m.textContent = "Couldn't reach the save service."; });
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest && ev.target.closest("#todc [data-a]");
    if (!t) { if (open && root && !root.contains(ev.target)) { open = false; paint(); } return; }
    var a = t.dataset.a;
    if (a === "toggle") { open = !open; paint(); if (open && !user) setTimeout(function () { var i = document.getElementById("todce"); if (i) i.focus(); }, 0); }
    else if (a === "mode") { mode = mode === "up" ? "in" : "up"; paint(); }
    else if (a === "go") submit();
    else if (a === "sync") push();
    else if (a === "out") { open = false; user = null; status = "out"; paint(); sb.auth.signOut({ scope: "local" }).catch(function () {}); }
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && ev.target && (ev.target.id === "todce" || ev.target.id === "todcp")) submit();
    if (ev.target && ev.target.closest && ev.target.closest("#todc")) ev.stopPropagation(); // don't trigger game hotkeys while typing
  }, true);
  function banner(text, actions) {
    var old = document.getElementById("todcb"); if (old) old.remove();
    var b = el('<div id="todcb" role="status"><span>' + esc(text) + "</span></div>");
    actions.forEach(function (a) {
      var btn = document.createElement("button"); btn.textContent = a[0];
      btn.onclick = function () { b.remove(); a[1](); }; b.appendChild(btn);
    });
    document.body.appendChild(b);
  }

  /* ---------- shared leaderboards (table arcade_scores, public read) ---------- */
  // Keeps each player's best score per board. Names are what players type, never emails.
  function submitScore(board, name, score, data) {
    if (!sb || !user) return Promise.resolve({ error: "signin" });
    name = String(name || "").trim().slice(0, 24) || "Player";
    return sb.from("arcade_scores").select("score").eq("user_id", user.id).eq("board", board).maybeSingle().then(function (r) {
      if (r.error) return { error: r.error.message };
      if (r.data && r.data.score >= score) return { kept: 1 };
      return sb.from("arcade_scores").upsert({ user_id: user.id, board: board, name: name, score: score, data: data || {}, updated_at: new Date().toISOString() }, { onConflict: "user_id,board" })
        .then(function (u) { return u.error ? { error: u.error.message } : { ok: 1 }; });
    });
  }
  function topScores(board, n) {
    return ready.then(function () {
      return sb.from("arcade_scores").select("name,score,data,updated_at").eq("board", board).order("score", { ascending: false }).order("updated_at", { ascending: true }).limit(n || 10);
    });
  }
  window.TOD_CLOUD = { push: push, pull: pull, submitScore: submitScore, topScores: topScores, signedIn: function () { return !!user; } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { paint(); start(); });
  else { paint(); start(); }
})();
