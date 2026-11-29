/* GlycoVir — Access Gate & Salted SHA-256 Authentication
 * Works across HTTPS (GitHub Pages), localhost, and file:// (downloaded ZIP).
 * Supports Username + Password as well as single Access Token sign-in.
 */
(function (global) {
  "use strict";

  const SESSION_KEY = "glycovir_auth_session_v1";

  // ── Pure-JS SHA-256 (FIPS 180-4) so file:// works without crypto.subtle ──
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function utf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(str);
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c < 0xd800 || c >= 0xe000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      else {
        i++;
        c = 0x10000 + (((c & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256Hex(message) {
    const bytes = utf8Bytes(String(message));
    const bitLen = bytes.length * 8;
    const totalLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(totalLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;

    const view = new DataView(buf.buffer);
    view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(totalLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

    const w = new Uint32Array(64);
    for (let offset = 0; offset < totalLen; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((v) => v.toString(16).padStart(8, "0"))
      .join("");
  }

  function safeEqual(a, b) {
    const sa = String(a || "");
    const sb = String(b || "");
    if (sa.length !== sb.length) return false;
    let diff = 0;
    for (let i = 0; i < sa.length; i++) {
      diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    }
    return diff === 0;
  }

  function isExpired(expiresAt) {
    if (!expiresAt) return false;
    const t = Date.parse(expiresAt + "T23:59:59Z");
    return !Number.isNaN(t) && Date.now() > t;
  }

  function getConfig() {
    return global.GlycoVirAuthConfig || { enabled: false, accounts: [], tokens: [] };
  }

  function readSession() {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      const sess = JSON.parse(raw);
      if (!sess || !sess.user || !sess.exp || Date.now() > sess.exp) {
        clearSession();
        return null;
      }
      return sess;
    } catch (_) {
      clearSession();
      return null;
    }
  }

  function writeSession(sess, remember) {
    const str = JSON.stringify(sess);
    sessionStorage.setItem(SESSION_KEY, str);
    if (remember) {
      localStorage.setItem(SESSION_KEY, str);
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }

  function verifyAccount(username, password) {
    const cfg = getConfig();
    const u = String(username || "").trim();
    const p = String(password || "");
    if (!u || !p) return { ok: false, reason: "Please enter both username and password." };

    for (const acc of cfg.accounts || []) {
      if (acc.username.toLowerCase() === u.toLowerCase()) {
        if (isExpired(acc.expiresAt)) {
          return { ok: false, reason: "This account has expired. Contact the lab administrator." };
        }
        const computed = sha256Hex(`${acc.salt}:${p}`);
        if (safeEqual(computed, acc.hash)) {
          return {
            ok: true,
            user: acc.username,
            role: acc.role || "Researcher",
            method: "password",
            rawSecret: p,
          };
        }
      }
    }
    return { ok: false, reason: "Invalid username or password." };
  }

  function verifyToken(token) {
    const cfg = getConfig();
    const t = String(token || "").trim();
    if (!t) return { ok: false, reason: "Please enter your access token." };

    for (const entry of cfg.tokens || []) {
      if (isExpired(entry.expiresAt)) continue;
      const computed = sha256Hex(`${entry.salt}:${t}`);
      if (safeEqual(computed, entry.hash)) {
        return {
          ok: true,
          user: entry.label || "Token User",
          role: entry.role || "Authorized User",
          method: "token",
          rawSecret: t,
        };
      }
    }
    return { ok: false, reason: "Invalid or expired access token." };
  }

  // ── UI Controller ────────────────────────────────────────────────
  let failedAttempts = 0;
  let lockedUntil = 0;

  function unlockUI(sess) {
    document.body.classList.remove("auth-locked");
    const overlay = document.getElementById("authOverlay");
    if (overlay) overlay.classList.add("hidden");

    const userArea = document.getElementById("authUserArea");
    const userLabel = document.getElementById("authUserLabel");
    if (userArea && userLabel && sess) {
      userLabel.textContent = sess.user;
      userArea.style.display = "inline-flex";
    }
  }

  function lockUI() {
    document.body.classList.add("auth-locked");
    const overlay = document.getElementById("authOverlay");
    if (overlay) overlay.classList.remove("hidden");
    const userArea = document.getElementById("authUserArea");
    if (userArea) userArea.style.display = "none";
  }

  function initAuthGate() {
    const cfg = getConfig();
    if (!cfg.enabled) {
      document.body.classList.remove("auth-locked");
      const overlay = document.getElementById("authOverlay");
      if (overlay) overlay.classList.add("hidden");
      return;
    }

    const existing = readSession();
    if (existing) {
      unlockUI(existing);
    } else {
      lockUI();
    }

    const modeTabs = document.querySelectorAll(".auth-tab");
    const userPanel = document.getElementById("authUserPanel");
    const tokenPanel = document.getElementById("authTokenPanel");
    const errEl = document.getElementById("authError");
    const form = document.getElementById("authForm");
    const rememberBox = document.getElementById("authRemember");
    const togglePassBtn = document.getElementById("toggleAuthSecret");
    const signOutBtn = document.getElementById("signOutBtn");

    let activeTab = "password";

    function setError(msg) {
      if (!errEl) return;
      if (!msg) {
        errEl.classList.remove("visible");
        errEl.textContent = "";
      } else {
        errEl.textContent = msg;
        errEl.classList.add("visible");
      }
    }

    modeTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        modeTabs.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeTab = btn.dataset.authMode;
        setError("");
        if (activeTab === "token") {
          userPanel.style.display = "none";
          tokenPanel.style.display = "block";
          document.getElementById("authTokenInput")?.focus();
        } else {
          userPanel.style.display = "block";
          tokenPanel.style.display = "none";
          document.getElementById("authUsernameInput")?.focus();
        }
      });
    });

    if (togglePassBtn) {
      togglePassBtn.addEventListener("click", () => {
        const pInput = document.getElementById("authPasswordInput");
        const tInput = document.getElementById("authTokenInput");
        const showing = pInput.type === "text";
        pInput.type = showing ? "password" : "text";
        tInput.type = showing ? "password" : "text";
        togglePassBtn.textContent = showing ? "Show" : "Hide";
      });
    }

    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        setError("");

        if (Date.now() < lockedUntil) {
          const secs = Math.ceil((lockedUntil - Date.now()) / 1000);
          setError(`Too many failed attempts. Please wait ${secs}s before trying again.`);
          return;
        }

        let res;
        if (activeTab === "token") {
          const tok = document.getElementById("authTokenInput").value;
          res = verifyToken(tok);
        } else {
          const u = document.getElementById("authUsernameInput").value;
          const p = document.getElementById("authPasswordInput").value;
          res = verifyAccount(u, p);
        }

        if (!res.ok) {
          failedAttempts++;
          const maxTry = cfg.maxFailedAttempts || 5;
          if (failedAttempts >= maxTry) {
            const cool = cfg.cooldownSeconds || 20;
            lockedUntil = Date.now() + cool * 1000;
            failedAttempts = 0;
            setError(`Too many failed attempts. Locked for ${cool} seconds.`);
          } else {
            setError(`${res.reason} (${maxTry - failedAttempts} attempt${maxTry - failedAttempts === 1 ? "" : "s"} left)`);
          }
          return;
        }

        failedAttempts = 0;
        const hours = Number(cfg.sessionHours) || 24;
        const sess = {
          user: res.user,
          role: res.role,
          method: res.method,
          // Keep token in memory/session only for optional local server Bearer header
          bearer: res.method === "token" ? res.rawSecret : "",
          exp: Date.now() + hours * 3600 * 1000,
        };
        writeSession(sess, Boolean(rememberBox && rememberBox.checked));

        // Clear form inputs
        document.getElementById("authPasswordInput").value = "";
        document.getElementById("authTokenInput").value = "";
        unlockUI(sess);
      });
    }

    if (signOutBtn) {
      signOutBtn.addEventListener("click", () => {
        clearSession();
        lockUI();
        setError("");
      });
    }
  }

  global.GlycoVirAuth = {
    sha256Hex,
    verifyAccount,
    verifyToken,
    getSession: readSession,
    isAuthenticated: () => !getConfig().enabled || Boolean(readSession()),
    signOut: () => {
      clearSession();
      lockUI();
    },
    getAuthHeaders: () => {
      const s = readSession();
      if (s && s.bearer) return { Authorization: `Bearer ${s.bearer}` };
      return {};
    },
  };

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initAuthGate);
    } else {
      initAuthGate();
    }
  }
})(window);
