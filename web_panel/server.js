#!/usr/bin/env node
/**
 * Global External — Panel Web y API de Licencias en Tiempo Real
 * Developer: David
 *
 * Endpoints públicos (app iOS):
 *   POST /api/license/check      -> Valida key + hwid (obligatorio contra servidor)
 *   POST /api/license/heartbeat  -> Mantiene sesión activa y devuelve usuarios en línea
 *   GET  /api/stats              -> Devuelve usuarios activos, modelo/log resumido
 *
 * Endpoints admin (requieren header x-admin-token o cookie ge_admin):
 *   POST /api/admin/login
 *   GET  /api/admin/dashboard
 *   POST /api/admin/licenses/create
 *   POST /api/admin/licenses/reset
 *   POST /api/admin/licenses/toggle-ban
 *   POST /api/admin/licenses/delete
 *   POST /api/admin/licenses/purge-used
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "david1234";
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const ACTIVE_WINDOW_MS = 2 * 60 * 1000; // 2 minutos para considerar usuario en línea
const MAX_LOGS = 200;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin I, O, 0, 1

// Tokens admin activos en memoria (se invalidan al reiniciar)
const adminSessions = new Set();

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initial = { licenses: {}, sessions: {}, logs: [] };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), "utf8");
  }
}

function readDb() {
  ensureDb();
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      licenses: parsed.licenses || {},
      sessions: parsed.sessions || {},
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    };
  } catch {
    return { licenses: {}, sessions: {}, logs: [] };
  }
}

function writeDb(db) {
  ensureDb();
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

function sanitizeKey(k) {
  if (typeof k !== "string") return "";
  return k.replace(/\u00A0/g, "").replace(/\s+/g, "").trim().toUpperCase();
}

function generateKey(prefix = "GLOBAL") {
  const cleanPrefix = (prefix || "GLOBAL")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10) || "GLOBAL";
  const block = () => {
    let out = "";
    for (let i = 0; i < 4; i++) {
      out += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
    }
    return out;
  };
  return `${cleanPrefix}-${block()}-${block()}-${block()}`;
}

function pruneActiveSessions(db) {
  const now = Date.now();
  const active = [];
  for (const [sid, sess] of Object.entries(db.sessions)) {
    if (now - (sess.lastSeenMs || 0) <= ACTIVE_WINDOW_MS) {
      active.push(sess);
    } else {
      delete db.sessions[sid];
    }
  }
  return active;
}

function appendLog(db, entry) {
  db.logs.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry,
  });
  if (db.logs.length > MAX_LOGS) {
    db.logs.length = MAX_LOGS;
  }
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) {
        req.destroy();
        reject(new Error("Payload demasiado grande"));
      }
    });
    req.on("end", () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, x-admin-token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(body);
}

function getAdminToken(req) {
  const hdr = req.headers["x-admin-token"];
  if (hdr) return String(hdr);
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/ge_admin=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

function requireAdmin(req, res) {
  const token = getAdminToken(req);
  if (!token || !adminSessions.has(token)) {
    sendJson(res, 401, { ok: false, error: "No autorizado" });
    return false;
  }
  return true;
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

function isExpired(lic) {
  if (!lic.expiresAt || lic.expiresAt === "permanente") return false;
  const ts = Date.parse(lic.expiresAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() >= ts;
}

async function handleApi(req, res, urlPath) {
  if (req.method === "OPTIONS") {
    return sendJson(res, 200, { ok: true });
  }

  // --- Validación obligatoria desde el IPA ---
  if (urlPath === "/api/license/check" && req.method === "POST") {
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const hwid = String(body.hwid || "").trim().slice(0, 128);
    const iosModel = String(body.iosModel || body.model || "iPhone").slice(0, 64);
    const iosVersion = String(body.iosVersion || "").slice(0, 32);
    const ip = clientIp(req);

    const db = readDb();
    const activeBefore = pruneActiveSessions(db);

    if (!key) {
      appendLog(db, {
        event: "CHECK",
        status: "VACIA",
        key: "(vacía)",
        hwid,
        iosModel,
        iosVersion,
        ip,
      });
      writeDb(db);
      return sendJson(res, 403, {
        ok: false,
        valid: false,
        estado: "invalid",
        mensaje: "Ingresa una licencia válida.",
      });
    }

    const lic = db.licenses[key];
    if (!lic) {
      appendLog(db, {
        event: "CHECK",
        status: "NO_EXISTE",
        key,
        hwid,
        iosModel,
        iosVersion,
        ip,
      });
      writeDb(db);
      return sendJson(res, 403, {
        ok: false,
        valid: false,
        estado: "invalid",
        mensaje: "Licencia no verificada o inexistente.",
      });
    }

    if (lic.banned) {
      appendLog(db, {
        event: "CHECK",
        status: "BANEADA",
        key,
        hwid,
        iosModel,
        iosVersion,
        ip,
      });
      writeDb(db);
      return sendJson(res, 403, {
        ok: false,
        valid: false,
        estado: "banned",
        mensaje: "Licencia bloqueada por el administrador.",
      });
    }

    if (isExpired(lic)) {
      appendLog(db, {
        event: "CHECK",
        status: "EXPIRADA",
        key,
        hwid,
        iosModel,
        iosVersion,
        ip,
      });
      writeDb(db);
      return sendJson(res, 403, {
        ok: false,
        valid: false,
        estado: "expired",
        expira: lic.expiresAt,
        mensaje: "Licencia expirada.",
      });
    }

    if (lic.hwid && hwid && lic.hwid !== hwid) {
      appendLog(db, {
        event: "CHECK",
        status: "OTRO_DISPOSITIVO",
        key,
        hwid,
        iosModel,
        iosVersion,
        ip,
      });
      writeDb(db);
      return sendJson(res, 403, {
        ok: false,
        valid: false,
        estado: "other_device",
        mensaje: "Esta licencia ya está vinculada a otro dispositivo.",
      });
    }

    // Activar o refrescar sesión
    const nowIso = new Date().toISOString();
    if (!lic.hwid && hwid) {
      lic.hwid = hwid;
      lic.usedAt = lic.usedAt || nowIso;
    }
    lic.lastSeenAt = nowIso;
    lic.iosModel = iosModel;
    lic.iosVersion = iosVersion;
    lic.uses = (lic.uses || 0) + 1;

    const sessId = hwid || key;
    db.sessions[sessId] = {
      id: sessId,
      key,
      iosModel,
      iosVersion,
      ip,
      lastSeenMs: Date.now(),
      lastSeenAt: nowIso,
    };

    const activeNow = pruneActiveSessions(db);
    appendLog(db, {
      event: "LOGIN",
      status: "VALIDA",
      key,
      hwid: lic.hwid || hwid,
      iosModel,
      iosVersion,
      ip,
    });
    writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      valid: true,
      estado: "active",
      expira: lic.expiresAt === "permanente" ? "permanente" : lic.expiresAt,
      activeUsers: activeNow.length,
      developer: "David",
      appName: "Global External",
      mensaje: "Licencia verificada · Global External",
    });
  }

  // --- Heartbeat para mantener el conteo de usuarios en tiempo real ---
  if (urlPath === "/api/license/heartbeat" && req.method === "POST") {
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const hwid = String(body.hwid || "").trim().slice(0, 128);
    const iosModel = String(body.iosModel || "iPhone").slice(0, 64);
    const iosVersion = String(body.iosVersion || "").slice(0, 32);

    const db = readDb();
    const lic = db.licenses[key];
    if (!lic || lic.banned || isExpired(lic) || (lic.hwid && hwid && lic.hwid !== hwid)) {
      return sendJson(res, 403, { ok: false, active: false });
    }

    const nowIso = new Date().toISOString();
    const sessId = hwid || key;
    db.sessions[sessId] = {
      id: sessId,
      key,
      iosModel,
      iosVersion,
      ip: clientIp(req),
      lastSeenMs: Date.now(),
      lastSeenAt: nowIso,
    };
    const active = pruneActiveSessions(db);
    writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      active: true,
      activeUsers: active.length,
      serverTime: nowIso,
    });
  }

  // --- Stats públicas resumidas para el módulo Log dentro de la app ---
  if (urlPath === "/api/stats" && req.method === "GET") {
    const db = readDb();
    const active = pruneActiveSessions(db);
    writeDb(db);
    return sendJson(res, 200, {
      ok: true,
      appName: "Global External",
      developer: "David",
      activeUsers: active.length,
      recentLogins: db.logs.slice(0, 10).map((l) => ({
        at: l.at,
        status: l.status,
        iosModel: l.iosModel,
        iosVersion: l.iosVersion,
      })),
    });
  }

  // --- Admin auth ---
  if (urlPath === "/api/admin/login" && req.method === "POST") {
    const body = await parseBody(req);
    if (String(body.password || "") !== ADMIN_PASSWORD) {
      return sendJson(res, 401, { ok: false, error: "Contraseña incorrecta" });
    }
    const token = crypto.randomBytes(24).toString("hex");
    adminSessions.add(token);
    res.setHeader(
      "Set-Cookie",
      `ge_admin=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax`
    );
    return sendJson(res, 200, { ok: true, token });
  }

  if (urlPath === "/api/admin/dashboard" && req.method === "GET") {
    if (!requireAdmin(req, res)) return;
    const db = readDb();
    const active = pruneActiveSessions(db);
    writeDb(db);
    const list = Object.values(db.licenses).sort((a, b) =>
      (b.createdAt || "").localeCompare(a.createdAt || "")
    );
    return sendJson(res, 200, {
      ok: true,
      activeUsers: active.length,
      sessions: active,
      licenses: list,
      logs: db.logs.slice(0, 80),
    });
  }

  if (urlPath === "/api/admin/licenses/create" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await parseBody(req);
    const count = Math.min(Math.max(Number(body.count || 1), 1), 100);
    const days = Number(body.days || 0); // 0 = permanente
    const prefix = String(body.prefix || "GLOBAL");
    const note = String(body.note || "").slice(0, 100);
    const customKey = sanitizeKey(body.customKey || "");

    const db = readDb();
    const created = [];
    const expiresAt =
      days > 0
        ? new Date(Date.now() + days * 86400 * 1000).toISOString()
        : "permanente";

    if (customKey) {
      if (db.licenses[customKey]) {
        return sendJson(res, 409, { ok: false, error: "Esa licencia ya existe" });
      }
      const lic = {
        key: customKey,
        createdAt: new Date().toISOString(),
        expiresAt,
        hwid: null,
        usedAt: null,
        lastSeenAt: null,
        iosModel: null,
        iosVersion: null,
        banned: false,
        uses: 0,
        note,
      };
      db.licenses[customKey] = lic;
      created.push(lic);
    } else {
      for (let i = 0; i < count; i++) {
        let k = generateKey(prefix);
        while (db.licenses[k]) k = generateKey(prefix);
        const lic = {
          key: k,
          createdAt: new Date().toISOString(),
          expiresAt,
          hwid: null,
          usedAt: null,
          lastSeenAt: null,
          iosModel: null,
          iosVersion: null,
          banned: false,
          uses: 0,
          note,
        };
        db.licenses[k] = lic;
        created.push(lic);
      }
    }

    appendLog(db, {
      event: "ADMIN_CREATE",
      status: "OK",
      key: created.map((c) => c.key).join(", ").slice(0, 120),
      iosModel: "Admin Web",
      iosVersion: `${created.length} key(s)`,
      ip: clientIp(req),
    });
    writeDb(db);
    return sendJson(res, 200, { ok: true, created });
  }

  if (urlPath === "/api/admin/licenses/reset" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const db = readDb();
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });

    if (lic.hwid && db.sessions[lic.hwid]) {
      delete db.sessions[lic.hwid];
    }
    lic.hwid = null;
    lic.iosModel = null;
    lic.iosVersion = null;
    appendLog(db, {
      event: "ADMIN_RESET",
      status: "RESET",
      key,
      iosModel: "Admin Web",
      iosVersion: "-",
      ip: clientIp(req),
    });
    writeDb(db);
    return sendJson(res, 200, { ok: true, license: lic });
  }

  if (urlPath === "/api/admin/licenses/toggle-ban" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const db = readDb();
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });

    lic.banned = !lic.banned;
    if (lic.banned && lic.hwid && db.sessions[lic.hwid]) {
      delete db.sessions[lic.hwid];
    }
    appendLog(db, {
      event: "ADMIN_BAN",
      status: lic.banned ? "BANEADA" : "DESBANEADA",
      key,
      iosModel: "Admin Web",
      iosVersion: "-",
      ip: clientIp(req),
    });
    writeDb(db);
    return sendJson(res, 200, { ok: true, license: lic });
  }

  if (urlPath === "/api/admin/licenses/delete" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const db = readDb();
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });

    if (lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
    delete db.licenses[key];
    appendLog(db, {
      event: "ADMIN_DELETE",
      status: "ELIMINADA",
      key,
      iosModel: "Admin Web",
      iosVersion: "-",
      ip: clientIp(req),
    });
    writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/licenses/purge-used" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await parseBody(req);
    const includeExpired = Boolean(body.includeExpired);
    const db = readDb();
    let removed = 0;

    for (const [k, lic] of Object.entries(db.licenses)) {
      const used = Boolean(lic.usedAt || lic.hwid || (lic.uses || 0) > 0);
      const expired = includeExpired && isExpired(lic);
      if (used || expired) {
        if (lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
        delete db.licenses[k];
        removed++;
      }
    }

    appendLog(db, {
      event: "ADMIN_PURGE_USED",
      status: `BORRADAS_${removed}`,
      key: `${removed} licencia(s)`,
      iosModel: "Admin Web",
      iosVersion: "-",
      ip: clientIp(req),
    });
    writeDb(db);
    return sendJson(res, 200, { ok: true, removed });
  }

  return sendJson(res, 404, { ok: false, error: "Ruta no encontrada" });
}

function serveStatic(res, urlPath) {
  const safePath = urlPath === "/" ? "/index.html" : urlPath;
  const full = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("404 Not Found");
  }
  const ext = path.extname(full).toLowerCase();
  const mime =
    ext === ".html"
      ? "text/html; charset=utf-8"
      : ext === ".css"
      ? "text/css; charset=utf-8"
      : ext === ".js"
      ? "application/javascript; charset=utf-8"
      : ext === ".png"
      ? "image/png"
      : ext === ".gif"
      ? "image/gif"
      : ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : "application/octet-stream";
  res.writeHead(200, { "Content-Type": mime });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (u.pathname.startsWith("/api/")) {
      await handleApi(req, res, u.pathname);
    } else {
      serveStatic(res, u.pathname);
    }
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || "Error interno" });
  }
});

if (require.main === module) {
  ensureDb();
  server.listen(PORT, () => {
    console.log(`[Global External Panel] http://localhost:${PORT}`);
  });
}

module.exports = { server, readDb, writeDb };
