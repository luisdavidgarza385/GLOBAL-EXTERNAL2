#!/usr/bin/env node
/**
 * Global External — Panel Web y API de Licencias en Tiempo Real (Hardened + Cloud 24/7)
 * Developer: David
 *
 * Persistencia:
 *  - Si UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN están definidos (Vercel / Render):
 *    guarda el estado en Upstash Redis (persistente 24/7 sin pérdida al reiniciar).
 *  - Si no, guarda en archivo local web_panel/data/db.json.
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "GLOBAL IOS19";
const APP_API_SECRET = process.env.APP_API_SECRET || "";
const SESSION_SIGNING_KEY = process.env.SESSION_SIGNING_KEY || crypto.createHash("sha256").update("ge-sess:" + ADMIN_PASSWORD).digest("hex");
const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").replace(/\/$/, "");
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";

const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const ACTIVE_WINDOW_MS = 2 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_LOGS = 200;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const loginAttempts = new Map();
const rateBuckets = new Map();
const revokedTokens = new Set();

const DEFAULT_IPA_URL = "https://raw.githubusercontent.com/luisdavidgarza385/GLOBAL-EXTERNAL2/main/downloads/Global_External_v5_SHLic_v3.ipa";

const DEFAULT_VIP = {
  certUrl: "https://www.mediafire.com/file/4fceb5ww0a6ewal/signed_khoindvn_fullchain_new.mobileconfig/file",
  ipaUrl: DEFAULT_IPA_URL,
  esignList: [
    { id: "es-1", name: "ESign · NongHyup Agribusiness", cert: "NongHyup Agribusiness", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/gapehdfihehk.plist" },
    { id: "es-2", name: "ESign · Ecolab", cert: "Ecolab", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/pbdioomecpke.plist" },
    { id: "es-3", name: "ESign · Ecolab V1", cert: "Ecolab V1", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/cichdmiagdhn.plist" },
    { id: "es-4", name: "ESign · Chengdu Railway", cert: "Chengdu Railway", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/mokcjhppidkm.plist" },
    { id: "es-5", name: "ESign · Viet Nam Rubber", cert: "Viet Nam Rubber", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/dgaefbobaeop.plist" },
    { id: "es-6", name: "ESign · Viet Nam Rubber V1", cert: "Viet Nam Rubber V1", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/jajfejcpifon.plist" },
    { id: "es-7", name: "ESign · Viet Nam Rubber V2", cert: "Viet Nam Rubber V2", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/ifaidfcbmgna.plist" },
    { id: "es-8", name: "ESign · RAKUTEN", cert: "RAKUTEN", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/gcocahddcinl.plist" },
    { id: "es-9", name: "ESign · Vietnam Electricity", cert: "Vietnam Electricity", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/fnenfnfigggm.plist" },
    { id: "es-10", name: "ESign · HSBC Bank", cert: "HSBC Bank", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/idcpodehdgbm.plist" },
    { id: "es-11", name: "ESign · Jiangsu Simcere", cert: "Jiangsu Simcere", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/namafilokpoh.plist" },
    { id: "es-12", name: "ESign · Jiangsu Simcere V1", cert: "Jiangsu Simcere V1", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/jgkbnpmnlaed.plist" },
    { id: "es-13", name: "ESign · Moving Increasingly", cert: "Moving Increasingly", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/dgjfclelmbbj.plist" },
    { id: "es-14", name: "ESign · Moving Increasingly V1", cert: "Moving Increasingly V1", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/kpcbaajmkbon.plist" },
    { id: "es-15", name: "ESign · China Telecom", cert: "China Telecom", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/pghpdpcgblmp.plist" },
    { id: "es-16", name: "ESign · China Telecom V1", cert: "China Telecom V1", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/bhpiamjijnip.plist" },
    { id: "es-17", name: "ESign · National Oilwell", cert: "National Oilwell", url: "itms-services://?action=download-manifest&url=https://website.khoindvn.io.vn/plists/kfccjimokhko.plist" }
  ],
};

function normalizeVip(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const rawIpa = typeof v.ipaUrl === "string" ? v.ipaUrl.trim() : "";
  const isOldDefault =
    rawIpa === "https://github.com/luisdavidgarza385/GLOBAL-EXTERNAL2/actions" ||
    rawIpa === "https://raw.githubusercontent.com/luisdavidgarza385/GLOBAL-EXTERNAL2/main/downloads/Global_External_v5_SHLic.ipa";
  return {
    certUrl: typeof v.certUrl === "string" && v.certUrl.trim() ? v.certUrl.trim() : DEFAULT_VIP.certUrl,
    ipaUrl: rawIpa && !isOldDefault ? rawIpa : DEFAULT_VIP.ipaUrl,
    esignList: Array.isArray(v.esignList) && v.esignList.length ? v.esignList : DEFAULT_VIP.esignList.map((x) => ({ ...x })),
  };
}

function isSafeDownloadUrl(u, allowItms = false) {
  if (typeof u !== "string") return false;
  const s = u.trim();
  if (allowItms && s.startsWith("itms-services://")) return true;
  return s.startsWith("https://");
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({ licenses: {}, sessions: {}, logs: [] }, null, 2), "utf8");
  }
}

async function upstashCmd(args) {
  const res = await fetch(UPSTASH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  return res.json();
}

function normalizeDb(parsed) {
  const p = parsed && typeof parsed === "object" ? parsed : {};
  const now = Date.now();
  const revokedJtis = Array.isArray(p.revokedJtis)
    ? p.revokedJtis.filter((r) => r && typeof r.jti === "string" && typeof r.exp === "number" && r.exp > now).slice(-500)
    : [];
  const rawLocks = p.loginLocks && typeof p.loginLocks === "object" ? p.loginLocks : {};
  const loginLocks = {};
  for (const [lip, rec] of Object.entries(rawLocks)) {
    if (rec && ((rec.blockedUntil && rec.blockedUntil > now) || (rec.resetAt && rec.resetAt > now))) {
      loginLocks[lip] = rec;
    }
  }
  const rawAvatars = p.avatars && typeof p.avatars === "object" ? p.avatars : {};
  const avatars = {};
  for (const [userKey, val] of Object.entries(rawAvatars)) {
    if (typeof val === "string" && val.startsWith("data:image/")) avatars[userKey] = val;
  }
  return {
    licenses: p.licenses || {},
    sessions: p.sessions || {},
    logs: Array.isArray(p.logs) ? p.logs : [],
    resellers: p.resellers && typeof p.resellers === "object" ? p.resellers : {},
    announcements: Array.isArray(p.announcements) ? p.announcements : [],
    chat: Array.isArray(p.chat) ? p.chat : [],
    vip: normalizeVip(p.vip),
    avatars,
    revokedJtis,
    loginLocks,
  };
}

function validateAvatarDataUrl(raw) {
  if (raw === "" || raw === null || raw === undefined) return "";
  if (typeof raw !== "string" || raw.length > 170000) return null;
  const m = raw.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const fmt = m[1];
  let buf;
  try {
    buf = Buffer.from(m[2], "base64");
  } catch {
    return null;
  }
  if (!buf.length || buf.length > 120 * 1024) return null;
  const isPng = fmt === "png" && buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = fmt === "jpeg" && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp = fmt === "webp" && buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP";
  if (!isPng && !isJpeg && !isWebp) return null;
  return `data:image/${fmt};base64,${m[2]}`;
}

async function readDb() {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      const r = await upstashCmd(["GET", "ge:db"]);
      if (r && r.result) {
        return normalizeDb(JSON.parse(r.result));
      }
      return normalizeDb(null);
    } catch {
      return normalizeDb(null);
    }
  }
  ensureDb();
  try {
    return normalizeDb(JSON.parse(fs.readFileSync(DB_PATH, "utf8")));
  } catch {
    return normalizeDb(null);
  }
}

async function writeDb(db) {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    await upstashCmd(["SET", "ge:db", JSON.stringify(db)]);
    return;
  }
  ensureDb();
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

function sanitizeKey(k) {
  if (typeof k !== "string") return "";
  return k.replace(/\u00A0/g, "").replace(/\s+/g, "").trim().toUpperCase().slice(0, 64);
}

function isValidKeyFormat(k) {
  return /^[A-Z0-9_-]{4,64}$/.test(k);
}

function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash("sha256").update(String(a || "")).digest();
  const hb = crypto.createHash("sha256").update(String(b || "")).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sanitizeUsername(u) {
  if (typeof u !== "string") return "";
  return u.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 32);
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(pw || ""), salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(pw, stored) {
  if (!stored || typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(String(pw || ""), salt, 32);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function createSignedToken(role = "admin", username = "David") {
  const payload = Buffer.from(
    JSON.stringify({
      role,
      username,
      iat: Date.now(),
      exp: Date.now() + SESSION_TTL_MS,
      jti: crypto.randomBytes(16).toString("hex"),
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SIGNING_KEY).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifySignedToken(token) {
  if (!token || typeof token !== "string" || revokedTokens.has(token)) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SIGNING_KEY).update(payload).digest("base64url");
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || typeof data.exp !== "number" || Date.now() >= data.exp) return null;
    return {
      role: data.role === "reseller" ? "reseller" : "admin",
      username: String(data.username || "David"),
      jti: String(data.jti || ""),
      exp: data.exp,
    };
  } catch {
    return null;
  }
}

function generateKey(prefix = "GLOBAL") {
  const cleanPrefix = (prefix || "GLOBAL").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "GLOBAL";
  const block = () => {
    let out = "";
    for (let i = 0; i < 4; i++) out += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
    return out;
  };
  return `${cleanPrefix}-${block()}-${block()}-${block()}`;
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim().slice(0, 64);
  return (req.socket?.remoteAddress || "unknown").slice(0, 64);
}

function checkRateLimit(bucket, ip, maxHits, windowMs) {
  const now = Date.now();
  const k = `${bucket}:${ip}`;
  let rec = rateBuckets.get(k);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(k, rec);
  }
  rec.count++;
  return rec.count <= maxHits;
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
  if (db.logs.length > MAX_LOGS) db.logs.length = MAX_LOGS;
}

function stripUnsafeKeys(obj) {
  if (!obj || typeof obj !== "object") return obj;
  delete obj.__proto__;
  delete obj.constructor;
  delete obj.prototype;
  return obj;
}

function parseBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(stripUnsafeKeys({ ...req.body }));
  }
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 256 * 1024) {
        req.destroy();
        reject(new Error("Payload demasiado grande"));
      }
    });
    req.on("end", () => {
      if (!data.trim()) return resolve({});
      try {
        const parsed = JSON.parse(data);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(new Error("JSON inválido"));
        }
        resolve(stripUnsafeKeys(parsed));
      } catch {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("error", reject);
  });
}

function securityHeaders(isApi, allowCrossOrigin = false) {
  const h = {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-DNS-Prefetch-Control": "off",
    "X-Permitted-Cross-Domain-Policies": "none",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=(), payment=(), usb=()",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
  };
  if (!allowCrossOrigin) {
    h["Cross-Origin-Opener-Policy"] = "same-origin";
    h["Cross-Origin-Resource-Policy"] = "same-origin";
  }
  if (isApi) h["Cache-Control"] = "no-store, no-cache, must-revalidate, private";
  return h;
}

function sendJson(res, status, obj, allowCrossOrigin = false) {
  const headers = {
    ...securityHeaders(true, allowCrossOrigin),
    "Content-Type": "application/json; charset=utf-8",
  };
  if (allowCrossOrigin) {
    headers["Access-Control-Allow-Origin"] = "*";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-GE-Timestamp, X-GE-Signature";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
}

function getAdminToken(req) {
  const hdr = req.headers["x-admin-token"];
  if (hdr) return String(hdr);
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/ge_admin=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

function verifySameOriginIfBrowser(req, res) {
  const secFetch = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetch && secFetch !== "same-origin" && secFetch !== "none") {
    sendJson(res, 403, { ok: false, error: "Solicitud cross-site bloqueada" });
    return false;
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        sendJson(res, 403, { ok: false, error: "Origen no permitido" });
        return false;
      }
    } catch {
      sendJson(res, 403, { ok: false, error: "Origen inválido" });
      return false;
    }
  } else if (req.headers.referer && host) {
    try {
      if (new URL(req.headers.referer).host !== host) {
        sendJson(res, 403, { ok: false, error: "Referer no permitido" });
        return false;
      }
    } catch {
      sendJson(res, 403, { ok: false, error: "Referer inválido" });
      return false;
    }
  }
  return true;
}

function requireAuth(req, res, db, adminOnly = false) {
  if (req.method === "POST" && !verifySameOriginIfBrowser(req, res)) return null;
  const token = getAdminToken(req);
  const sess = verifySignedToken(token);
  if (!sess || (sess.jti && (db?.revokedJtis || []).some((r) => r.jti === sess.jti))) {
    sendJson(res, 401, { ok: false, error: "No autorizado" });
    return null;
  }
  if (sess.role === "reseller") {
    if (adminOnly) {
      sendJson(res, 403, { ok: false, error: "Solo el administrador principal puede hacer esto." });
      return null;
    }
    const r = db?.resellers?.[sess.username];
    if (!r || !r.active) {
      sendJson(res, 401, { ok: false, error: "Cuenta de sub-reseller desactivada o eliminada." });
      return null;
    }
  }
  return sess;
}

function verifyAppSignature(req, rawBodyObj) {
  if (!APP_API_SECRET) return true;
  const ts = Number(req.headers["x-ge-timestamp"] || 0);
  const sig = String(req.headers["x-ge-signature"] || "");
  if (!ts || !sig || Math.abs(Date.now() - ts) > 5 * 60 * 1000) return false;
  const expected = crypto
    .createHmac("sha256", APP_API_SECRET)
    .update(`${ts}.${JSON.stringify(rawBodyObj)}`)
    .digest("hex");
  return timingSafeEqualStr(sig, expected);
}

function isExpired(lic) {
  if (!lic.expiresAt || lic.expiresAt === "permanente") return false;
  const ts = Date.parse(lic.expiresAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() >= ts;
}

async function handleApi(req, res, urlPath) {
  const ip = clientIp(req);
  const isPublicAppApi =
    urlPath === "/api/license/check" ||
    urlPath === "/api/license/heartbeat" ||
    urlPath === "/api/stats" ||
    urlPath === "/api/health";

  if (req.method === "OPTIONS") {
    return sendJson(res, 200, { ok: true }, isPublicAppApi);
  }

  if (urlPath === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, status: "up", storage: UPSTASH_URL ? "upstash" : "local" }, true);
  }

  if (!checkRateLimit("global", ip, 120, 60 * 1000)) {
    return sendJson(res, 429, { ok: false, error: "Demasiadas solicitudes" }, isPublicAppApi);
  }

  if (urlPath === "/api/license/check" && req.method === "POST") {
    if (!checkRateLimit("check", ip, 30, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, valid: false, mensaje: "Demasiados intentos, espera 1 minuto." }, true);
    }
    const body = await parseBody(req);
    if (!verifyAppSignature(req, body)) {
      return sendJson(res, 403, { ok: false, valid: false, mensaje: "Firma de aplicación inválida." }, true);
    }

    const key = sanitizeKey(body.key);
    const hwid = String(body.hwid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128);
    const iosModel = String(body.iosModel || body.model || "iPhone").replace(/[<>]/g, "").slice(0, 64);
    const iosVersion = String(body.iosVersion || "").replace(/[<>]/g, "").slice(0, 32);

    const db = await readDb();
    pruneActiveSessions(db);

    if (!key || !isValidKeyFormat(key)) {
      appendLog(db, { event: "CHECK", status: "FORMATO_INVALIDO", key: key || "(vacía)", hwid, iosModel, iosVersion, ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, estado: "invalid", mensaje: "No verificar: licencia inválida." }, true);
    }

    const lic = db.licenses[key];
    if (!lic) {
      appendLog(db, { event: "CHECK", status: "NO_EXISTE", key, hwid, iosModel, iosVersion, ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, estado: "invalid", mensaje: "No verificar: licencia no encontrada." }, true);
    }

    if (lic.banned) {
      appendLog(db, { event: "CHECK", status: "BANEADA", key, hwid, iosModel, iosVersion, ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, estado: "banned", mensaje: "Licencia bloqueada por el administrador." }, true);
    }

    if (isExpired(lic)) {
      appendLog(db, { event: "CHECK", status: "EXPIRADA", key, hwid, iosModel, iosVersion, ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, estado: "expired", expira: lic.expiresAt, mensaje: "Licencia expirada." }, true);
    }

    if (lic.hwid && hwid && lic.hwid !== hwid) {
      appendLog(db, { event: "CHECK", status: "OTRO_DISPOSITIVO", key, hwid, iosModel, iosVersion, ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, estado: "other_device", mensaje: "Esta licencia ya está vinculada a otro dispositivo." }, true);
    }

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
    db.sessions[sessId] = { id: sessId, key, iosModel, iosVersion, ip, lastSeenMs: Date.now(), lastSeenAt: nowIso };

    const activeNow = pruneActiveSessions(db);
    appendLog(db, { event: "LOGIN", status: "VALIDA", key, hwid: lic.hwid || hwid, iosModel, iosVersion, ip });
    await writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      valid: true,
      estado: "active",
      expira: lic.expiresAt === "permanente" ? "permanente" : lic.expiresAt,
      activeUsers: activeNow.length,
      developer: "David",
      appName: "Global External",
      mensaje: "Licencia verificada · Global External",
    }, true);
  }

  if (urlPath === "/api/license/heartbeat" && req.method === "POST") {
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const hwid = String(body.hwid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128);
    const iosModel = String(body.iosModel || "iPhone").replace(/[<>]/g, "").slice(0, 64);
    const iosVersion = String(body.iosVersion || "").replace(/[<>]/g, "").slice(0, 32);

    const db = await readDb();
    const lic = db.licenses[key];
    if (!lic || lic.banned || isExpired(lic) || (lic.hwid && hwid && lic.hwid !== hwid)) {
      return sendJson(res, 403, { ok: false, active: false }, true);
    }

    const nowIso = new Date().toISOString();
    const sessId = hwid || key;
    db.sessions[sessId] = { id: sessId, key, iosModel, iosVersion, ip, lastSeenMs: Date.now(), lastSeenAt: nowIso };
    const active = pruneActiveSessions(db);
    await writeDb(db);
    return sendJson(res, 200, { ok: true, active: true, activeUsers: active.length, serverTime: nowIso }, true);
  }

  if (urlPath === "/api/stats" && req.method === "GET") {
    const db = await readDb();
    const active = pruneActiveSessions(db);
    await writeDb(db);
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
    }, true);
  }

  if (urlPath === "/api/vip/unlock" && req.method === "POST") {
    if (!checkRateLimit("vip", ip, 25, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: "Demasiados intentos, espera 1 minuto." });
    }
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const db = await readDb();
    if (!key || !isValidKeyFormat(key)) {
      return sendJson(res, 403, { ok: false, valid: false, error: "Formato de licencia inválido." });
    }
    const lic = db.licenses[key];
    if (!lic) {
      appendLog(db, { event: "VIP_FAIL", status: "NO_EXISTE", key, iosModel: "Web VIP", iosVersion: "-", ip });
      await writeDb(db);
      return sendJson(res, 403, { ok: false, valid: false, error: "Licencia no encontrada." });
    }
    if (lic.banned) {
      return sendJson(res, 403, { ok: false, valid: false, error: "Licencia bloqueada por el administrador." });
    }
    if (isExpired(lic)) {
      return sendJson(res, 403, { ok: false, valid: false, error: "Licencia expirada." });
    }
    appendLog(db, { event: "VIP_UNLOCK", status: "VALIDA", key, iosModel: "Web VIP", iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, {
      ok: true,
      valid: true,
      expiresAt: lic.expiresAt,
      vip: normalizeVip(db.vip),
    });
  }

  if (urlPath === "/api/admin/login" && req.method === "POST") {
    if (!verifySameOriginIfBrowser(req, res)) return;
    if (!checkRateLimit("login_burst", ip, 12, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: "Demasiados intentos seguidos. Espera 1 minuto." });
    }
    const now = Date.now();
    const db = await readDb();
    const memRec = loginAttempts.get(ip);
    const dbRec = db.loginLocks[ip];
    const rec =
      (dbRec && (dbRec.blockedUntil > now || dbRec.resetAt > now) ? dbRec : null) ||
      memRec ||
      { count: 0, resetAt: now + 15 * 60 * 1000, blockedUntil: 0 };

    if (rec.blockedUntil > now) {
      return sendJson(res, 429, { ok: false, error: "Demasiados intentos fallidos. Espera 15 minutos." });
    }
    if (now > rec.resetAt) {
      rec.count = 0;
      rec.resetAt = now + 15 * 60 * 1000;
    }

    const body = await parseBody(req);
    const rawUser = sanitizeUsername(body.username || "");
    const password = String(body.password || "");

    let sessionRole = null;
    let sessionUser = null;

    if (!rawUser || rawUser === "admin" || rawUser === "david") {
      if (timingSafeEqualStr(password, ADMIN_PASSWORD)) {
        sessionRole = "admin";
        sessionUser = "David";
      }
    } else {
      const resRec = db.resellers[rawUser];
      if (resRec && resRec.active && verifyPassword(password, resRec.passwordHash)) {
        sessionRole = "reseller";
        sessionUser = rawUser;
      }
    }

    if (!sessionRole) {
      rec.count++;
      if (rec.count >= 5) rec.blockedUntil = now + 15 * 60 * 1000;
      loginAttempts.set(ip, rec);
      db.loginLocks[ip] = rec;
      appendLog(db, {
        event: "ADMIN_FAIL",
        status: "RECHAZADO",
        key: rawUser || "admin",
        iosModel: "Web",
        iosVersion: "-",
        ip,
      });
      await writeDb(db);
      return sendJson(res, 401, { ok: false, error: "Usuario o contraseña incorrecta" });
    }

    loginAttempts.delete(ip);
    if (db.loginLocks[ip]) {
      delete db.loginLocks[ip];
      await writeDb(db);
    }
    const token = createSignedToken(sessionRole, sessionUser);
    const isHttps = req.headers["x-forwarded-proto"] === "https";
    const secureFlag = isHttps ? "; Secure" : "";
    res.setHeader("Set-Cookie", `ge_admin=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict${secureFlag}`);
    return sendJson(res, 200, { ok: true, token, role: sessionRole, username: sessionUser });
  }

  if (urlPath === "/api/admin/logout" && req.method === "POST") {
    if (!verifySameOriginIfBrowser(req, res)) return;
    const token = getAdminToken(req);
    if (token) {
      revokedTokens.add(token);
      const sess = verifySignedToken(token);
      if (sess && sess.jti) {
        const db = await readDb();
        db.revokedJtis.push({ jti: sess.jti, exp: sess.exp || Date.now() + SESSION_TTL_MS });
        await writeDb(db);
      }
    }
    res.setHeader("Set-Cookie", "ge_admin=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict");
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/dashboard" && req.method === "GET") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const active = pruneActiveSessions(db);
    await writeDb(db);

    const isAdmin = sess.role === "admin";
    const allLicenses = Object.values(db.licenses).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    const licenses = isAdmin ? allLicenses : allLicenses.filter((l) => l.createdBy === sess.username);
    const ownKeys = new Set(licenses.map((l) => l.key));
    const sessions = isAdmin ? active : active.filter((s) => ownKeys.has(s.key));
    const logs = isAdmin ? db.logs.slice(0, 80) : db.logs.filter((l) => ownKeys.has(l.key)).slice(0, 80);

    const resellers = isAdmin
      ? Object.values(db.resellers)
          .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
          .map((r) => ({
            username: r.username,
            active: Boolean(r.active),
            note: r.note || "",
            createdAt: r.createdAt,
            licenseCount: allLicenses.filter((l) => l.createdBy === r.username).length,
          }))
      : [];

    return sendJson(res, 200, {
      ok: true,
      user: { role: sess.role, username: sess.username },
      avatarUrl: db.avatars[sess.username] || "",
      avatars: db.avatars,
      activeUsers: sessions.length,
      sessions,
      licenses,
      resellers,
      announcements: db.announcements.slice(0, 50),
      chat: db.chat.slice(-100),
      vip: isAdmin ? normalizeVip(db.vip) : null,
      logs,
    });
  }

  if (urlPath === "/api/admin/licenses/create" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const count = Math.min(Math.max(Math.floor(Number(body.count || 1)), 1), 100);
    const rawDays = Number(body.days ?? 0);
    const days = Number.isFinite(rawDays) ? Math.min(Math.max(Math.floor(rawDays), 0), 36500) : 0;
    const prefix = String(body.prefix || "GLOBAL");
    const note = String(body.note || "").replace(/[<>]/g, "").slice(0, 100);
    const customKey = sanitizeKey(body.customKey || "");

    const created = [];
    const seenInBatch = new Set();
    const expiresAt = days > 0 ? new Date(Date.now() + days * 86400 * 1000).toISOString() : "permanente";
    const nowIso = new Date().toISOString();

    if (customKey) {
      if (!isValidKeyFormat(customKey)) {
        return sendJson(res, 400, { ok: false, error: "Formato inválido (usa A-Z, 0-9, guiones, 4-64 chars)" });
      }
      if (db.licenses[customKey]) {
        return sendJson(res, 409, { ok: false, error: "Esa licencia ya existe y no puede repetirse" });
      }
      const lic = {
        key: customKey, createdAt: nowIso, expiresAt, days,
        createdBy: sess.username, createdByRole: sess.role,
        hwid: null, usedAt: null, lastSeenAt: null, iosModel: null, iosVersion: null,
        banned: false, uses: 0, note,
      };
      db.licenses[customKey] = lic;
      created.push(lic);
    } else {
      for (let i = 0; i < count; i++) {
        let k = generateKey(prefix);
        let guard = 0;
        while ((db.licenses[k] || seenInBatch.has(k)) && guard < 200) {
          k = generateKey(prefix);
          guard++;
        }
        if (db.licenses[k] || seenInBatch.has(k)) {
          return sendJson(res, 500, { ok: false, error: "No se pudo generar clave única, intenta de nuevo" });
        }
        seenInBatch.add(k);
        const lic = {
          key: k, createdAt: nowIso, expiresAt, days,
          createdBy: sess.username, createdByRole: sess.role,
          hwid: null, usedAt: null, lastSeenAt: null, iosModel: null, iosVersion: null,
          banned: false, uses: 0, note,
        };
        db.licenses[k] = lic;
        created.push(lic);
      }
    }

    appendLog(db, {
      event: sess.role === "reseller" ? `RESELLER_${sess.username}` : "ADMIN_CREATE",
      status: "OK",
      key: created.map((c) => c.key).join(", ").slice(0, 120),
      iosModel: sess.username,
      iosVersion: `${created.length} key(s)`,
      ip,
    });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, created });
  }

  if (urlPath === "/api/admin/licenses/reset" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });
    if (sess.role === "reseller" && lic.createdBy !== sess.username) {
      return sendJson(res, 403, { ok: false, error: "No puedes modificar licencias de otro usuario" });
    }

    if (lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
    lic.hwid = null;
    lic.iosModel = null;
    lic.iosVersion = null;
    appendLog(db, { event: "ADMIN_RESET", status: "RESET", key, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, license: lic });
  }

  if (urlPath === "/api/admin/licenses/toggle-ban" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });
    if (sess.role === "reseller" && lic.createdBy !== sess.username) {
      return sendJson(res, 403, { ok: false, error: "No puedes modificar licencias de otro usuario" });
    }

    lic.banned = !lic.banned;
    if (lic.banned && lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
    appendLog(db, { event: "ADMIN_BAN", status: lic.banned ? "BANEADA" : "DESBANEADA", key, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, license: lic });
  }

  if (urlPath === "/api/admin/licenses/delete" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const key = sanitizeKey(body.key);
    const lic = db.licenses[key];
    if (!lic) return sendJson(res, 404, { ok: false, error: "No encontrada" });
    if (sess.role === "reseller" && lic.createdBy !== sess.username) {
      return sendJson(res, 403, { ok: false, error: "No puedes eliminar licencias de otro usuario" });
    }

    if (lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
    delete db.licenses[key];
    appendLog(db, { event: "ADMIN_DELETE", status: "ELIMINADA", key, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/licenses/purge-used" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const includeExpired = Boolean(body.includeExpired);
    let removed = 0;

    for (const [k, lic] of Object.entries(db.licenses)) {
      if (sess.role === "reseller" && lic.createdBy !== sess.username) continue;
      const used = Boolean(lic.usedAt || lic.hwid || (lic.uses || 0) > 0);
      const expired = includeExpired && isExpired(lic);
      if (used || expired) {
        if (lic.hwid && db.sessions[lic.hwid]) delete db.sessions[lic.hwid];
        delete db.licenses[k];
        removed++;
      }
    }

    appendLog(db, { event: "ADMIN_PURGE_USED", status: `BORRADAS_${removed}`, key: `${removed} licencia(s)`, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, removed });
  }

  if (urlPath === "/api/admin/licenses/delete-all" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const total = Object.keys(db.licenses).length;
    db.licenses = {};
    db.sessions = {};
    db.logs = [];
    await writeDb(db);
    return sendJson(res, 200, { ok: true, removed: total });
  }

  if (urlPath === "/api/admin/resellers/create" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const username = sanitizeUsername(body.username || "");
    const password = String(body.password || "");
    const note = String(body.note || "").replace(/[<>]/g, "").slice(0, 100);

    if (username.length < 3 || username === "admin" || username === "david") {
      return sendJson(res, 400, { ok: false, error: "Usuario inválido (mínimo 3 caracteres, distinto de admin)" });
    }
    if (password.length < 4) {
      return sendJson(res, 400, { ok: false, error: "La contraseña debe tener al menos 4 caracteres" });
    }
    if (db.resellers[username]) {
      return sendJson(res, 409, { ok: false, error: "Ese usuario sub-reseller ya existe" });
    }

    db.resellers[username] = {
      username,
      passwordHash: hashPassword(password),
      active: true,
      note,
      createdAt: new Date().toISOString(),
    };
    appendLog(db, { event: "RESELLER_CREATE", status: "OK", key: username, iosModel: sess.username, iosVersion: "Sub-Reseller", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, reseller: { username, active: true, note } });
  }

  if (urlPath === "/api/admin/resellers/toggle" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const username = sanitizeUsername(body.username || "");
    const r = db.resellers[username];
    if (!r) return sendJson(res, 404, { ok: false, error: "Sub-reseller no encontrado" });
    r.active = !r.active;
    appendLog(db, { event: "RESELLER_TOGGLE", status: r.active ? "ACTIVO" : "PAUSADO", key: username, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, active: r.active });
  }

  if (urlPath === "/api/admin/resellers/delete" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const username = sanitizeUsername(body.username || "");
    if (!db.resellers[username]) return sendJson(res, 404, { ok: false, error: "Sub-reseller no encontrado" });
    delete db.resellers[username];
    if (db.avatars && db.avatars[username]) delete db.avatars[username];
    appendLog(db, { event: "RESELLER_DELETE", status: "ELIMINADO", key: username, iosModel: sess.username, iosVersion: "-", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/profile/avatar" && req.method === "POST") {
    if (!checkRateLimit("avatar", ip, 15, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: "Demasiados cambios seguidos, espera un minuto." });
    }
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const valid = validateAvatarDataUrl(body.avatarDataUrl || "");
    if (valid === null) {
      return sendJson(res, 400, { ok: false, error: "Imagen inválida (usa PNG, JPG o WEBP menor a 120 KB)." });
    }
    if (!valid) {
      delete db.avatars[sess.username];
    } else {
      db.avatars[sess.username] = valid;
    }
    await writeDb(db);
    return sendJson(res, 200, { ok: true, avatarUrl: db.avatars[sess.username] || "", avatars: db.avatars });
  }

  if (urlPath === "/api/admin/announcements/create" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const title = String(body.title || "Actualización del sistema").replace(/[<>]/g, "").trim().slice(0, 80) || "Actualización";
    const message = String(body.message || "").replace(/[<>]/g, "").trim().slice(0, 800);
    if (!message) {
      return sendJson(res, 400, { ok: false, error: "Escribe el mensaje del anuncio" });
    }
    const item = {
      id: crypto.randomUUID(),
      title,
      message,
      author: sess.username,
      at: new Date().toISOString(),
    };
    db.announcements.unshift(item);
    if (db.announcements.length > 50) db.announcements.length = 50;
    appendLog(db, { event: "ANUNCIO_GLOBAL", status: "OK", key: title.slice(0, 40), iosModel: sess.username, iosVersion: "Web", ip });
    await writeDb(db);
    return sendJson(res, 200, { ok: true, announcement: item });
  }

  if (urlPath === "/api/admin/announcements/delete" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const id = String(body.id || "");
    db.announcements = db.announcements.filter((a) => a.id !== id);
    await writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/chat/send" && req.method === "POST") {
    if (!checkRateLimit("chat", ip, 25, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: "Demasiados mensajes seguidos, espera un momento." });
    }
    const db = await readDb();
    const sess = requireAuth(req, res, db, false);
    if (!sess) return;
    const body = await parseBody(req);
    const message = String(body.message || "").replace(/[<>]/g, "").trim().slice(0, 500);
    if (!message) {
      return sendJson(res, 400, { ok: false, error: "Escribe un mensaje para enviar" });
    }
    const msg = {
      id: crypto.randomUUID(),
      author: sess.username,
      role: sess.role,
      message,
      at: new Date().toISOString(),
    };
    db.chat.push(msg);
    if (db.chat.length > 150) db.chat = db.chat.slice(-150);
    await writeDb(db);
    return sendJson(res, 200, { ok: true, message: msg });
  }

  if (urlPath === "/api/admin/chat/delete" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const id = String(body.id || "");
    db.chat = db.chat.filter((m) => m.id !== id);
    await writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/chat/clear" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    db.chat = [];
    await writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (urlPath === "/api/admin/vip/save" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const certUrl = String(body.certUrl || "").trim();
    const ipaUrl = String(body.ipaUrl || "").trim();
    if (!isSafeDownloadUrl(certUrl, false) || !isSafeDownloadUrl(ipaUrl, false)) {
      return sendJson(res, 400, { ok: false, error: "Las URLs deben comenzar con https://" });
    }
    const cur = normalizeVip(db.vip);
    db.vip = { ...cur, certUrl, ipaUrl };
    await writeDb(db);
    return sendJson(res, 200, { ok: true, vip: db.vip });
  }

  if (urlPath === "/api/admin/vip/esign/add" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const name = String(body.name || "").replace(/[<>]/g, "").trim().slice(0, 64);
    const cert = String(body.cert || "").replace(/[<>]/g, "").trim().slice(0, 64);
    const url = String(body.url || "").trim();
    if (!name || !isSafeDownloadUrl(url, true)) {
      return sendJson(res, 400, { ok: false, error: "Nombre y URL (https:// o itms-services://) obligatorios" });
    }
    const cur = normalizeVip(db.vip);
    cur.esignList.unshift({ id: crypto.randomUUID(), name, cert: cert || "Enterprise", url });
    db.vip = cur;
    await writeDb(db);
    return sendJson(res, 200, { ok: true, vip: db.vip });
  }

  if (urlPath === "/api/admin/vip/esign/delete" && req.method === "POST") {
    const db = await readDb();
    const sess = requireAuth(req, res, db, true);
    if (!sess) return;
    const body = await parseBody(req);
    const id = String(body.id || "");
    const cur = normalizeVip(db.vip);
    cur.esignList = cur.esignList.filter((e) => e.id !== id);
    db.vip = cur;
    await writeDb(db);
    return sendJson(res, 200, { ok: true, vip: db.vip });
  }

  return sendJson(res, 404, { ok: false, error: "Ruta no encontrada" });
}

function serveStatic(res, urlPath) {
  const safePath =
    urlPath === "/" || urlPath === "/vip"
      ? "/index.html"
      : urlPath === "/favicon.ico"
      ? "/assets/GlobalLogo.png"
      : urlPath;
  const full = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { ...securityHeaders(false), "Content-Type": "text/plain; charset=utf-8" });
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
  res.writeHead(200, { ...securityHeaders(false), "Content-Type": mime });
  fs.createReadStream(full).pipe(res);
}

async function requestHandler(req, res) {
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
}

const server = http.createServer(requestHandler);

if (require.main === module) {
  ensureDb();
  server.listen(PORT, () => {
    console.log(`[Global External Panel] http://localhost:${PORT}`);
  });
}

module.exports = { server, requestHandler, readDb, writeDb };
