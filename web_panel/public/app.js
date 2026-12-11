let state = {
  user: { role: "admin", username: "David" },
  licenses: [],
  resellers: [],
  announcements: [],
  chat: [],
  logs: [],
  activeUsers: 0,
};
let activeTab = "create";
let activeFilter = "all";
let lastCreated = [];

const TAB_TITLES = {
  create: "Crear Licencias",
  licenses: "Licencias",
  resellers: "Sub-Resellers",
  announcements: "Anuncios Oficiales",
  chat: "Chat Global",
  vipadmin: "Descargas VIP",
  logs: "Log en Vivo",
};

const ANN_SEEN_KEY = "ge_last_seen_ann_at";
function getLastSeenAnnAt() {
  return localStorage.getItem(ANN_SEEN_KEY) || "";
}
function markAnnouncementsRead() {
  const newest = (state.announcements || [])[0];
  const ts = newest ? newest.at : new Date().toISOString();
  localStorage.setItem(ANN_SEEN_KEY, ts);
  renderCommunications();
}

async function api(url, body) {
  const opts = {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const json = await res.json();
  if (res.status === 401) {
    document.getElementById("appView").classList.add("hidden");
    document.getElementById("loginView").classList.remove("hidden");
  }
  return { status: res.status, ...json };
}

function switchTab(tab) {
  activeTab = tab;
  for (const t of ["create", "licenses", "resellers", "announcements", "chat", "vipadmin", "logs"]) {
    const sec = document.getElementById(`tab-${t}`);
    if (sec) sec.classList.toggle("hidden", t !== tab);
  }
  for (const btn of document.querySelectorAll(".nav-btn")) {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  }
  const topTitle = document.getElementById("topbarTitle");
  if (topTitle) topTitle.textContent = TAB_TITLES[tab] || "Panel";
  if (tab === "announcements") markAnnouncementsRead();
  if (tab === "chat") {
    const box = document.getElementById("chatBox");
    if (box) box.scrollTop = box.scrollHeight;
  }
}

async function adminLogin() {
  const username = document.getElementById("adminUser").value.trim();
  const password = document.getElementById("adminPass").value;
  const r = await api("/api/admin/login", { username, password });
  if (!r.ok) {
    document.getElementById("loginErr").textContent = r.error || "Error";
    return;
  }
  document.getElementById("adminPass").value = "";
  document.getElementById("loginErr").textContent = "";
  document.getElementById("loginView").classList.add("hidden");
  document.getElementById("appView").classList.remove("hidden");
  lastCreated = [];
  switchTab("create");
  await refresh();
}

async function adminLogout() {
  await api("/api/admin/logout", {});
  document.getElementById("appView").classList.add("hidden");
  document.getElementById("loginView").classList.remove("hidden");
}

async function refresh() {
  const r = await api("/api/admin/dashboard");
  if (!r.ok) return;
  document.getElementById("loginView").classList.add("hidden");
  document.getElementById("appView").classList.remove("hidden");
  state = r;
  applyRoleUI();
  renderAll();
}

function isSafeImageDataUrl(u) {
  return typeof u === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(u);
}

function renderUserAvatar() {
  const name = state.user?.username || "David";
  const avEl = document.getElementById("userAvatar");
  const clearBtn = document.getElementById("btnClearAvatar");
  const url = state.avatarUrl || state.avatars?.[name] || "";
  avEl.replaceChildren();
  if (isSafeImageDataUrl(url)) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = name;
    avEl.appendChild(img);
    clearBtn.classList.remove("hidden");
  } else {
    avEl.textContent = name.slice(0, 1).toUpperCase();
    clearBtn.classList.add("hidden");
  }
}

function applyRoleUI() {
  const isAdmin = !state.user || state.user.role === "admin";
  const name = state.user?.username || "David";
  document.getElementById("userDisplayName").textContent = name;
  document.getElementById("roleSubtitle").textContent = isAdmin ? "Administrador" : "Sub-Reseller";
  renderUserAvatar();
  document.getElementById("navResellersBtn").classList.toggle("hidden", !isAdmin);
  document.getElementById("navVipAdminBtn").classList.toggle("hidden", !isAdmin);
  document.getElementById("btnDeleteAll").classList.toggle("hidden", !isAdmin);
  document.getElementById("annAdminFormCard").classList.toggle("hidden", !isAdmin);
  document.getElementById("btnClearChat").classList.toggle("hidden", !isAdmin);
  if (!isAdmin && (activeTab === "resellers" || activeTab === "vipadmin")) switchTab("create");
}

function fmtDate(d) {
  if (!d || d === "permanente") return "Permanente";
  return new Date(d).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
}

function makeBtn(label, cls, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function makeCell(text, cls, label) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  if (label) td.setAttribute("data-label", label);
  td.textContent = text;
  return td;
}

function setMsg(txt, targetId = "actionMsg") {
  const el = document.getElementById(targetId);
  if (el) el.textContent = txt || "";
}

async function copyTextSafe(text) {
  const val = String(text || "");
  if (!val) return false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(val);
      return true;
    } catch {
      // Fallback abajo para iOS Safari / webviews
    }
  }
  const ta = document.createElement("textarea");
  ta.value = val;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.left = "-9999px";
  ta.style.fontSize = "16px";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, val.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

function flashCopied(btnEl, tempText = "✓ Copiada") {
  if (!btnEl) return;
  const orig = btnEl.dataset.origLabel || btnEl.textContent;
  btnEl.dataset.origLabel = orig;
  btnEl.textContent = tempText;
  btnEl.classList.add("btn-copied");
  clearTimeout(btnEl._copyTimer);
  btnEl._copyTimer = setTimeout(() => {
    btnEl.textContent = orig;
    btnEl.classList.remove("btn-copied");
  }, 1800);
}

async function copyKey(k, targetId = "licActionMsg", btnEl = null) {
  const ok = await copyTextSafe(k);
  if (ok) {
    flashCopied(btnEl);
    setMsg(`Copiada: ${k}`, targetId);
  } else {
    setMsg("Toca y mantén sobre la clave para copiar.", targetId);
  }
}

function updatePreview() {
  const prefix = (document.getElementById("prefixInput").value || "GLOBAL")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10) || "GLOBAL";
  const custom = (document.getElementById("customKeyInput").value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  const count = Math.min(Math.max(Math.floor(Number(document.getElementById("countInput").value || 1)), 1), 100);
  const daysRaw = Number(document.getElementById("daysInput").value);
  const days = Number.isFinite(daysRaw) && daysRaw >= 0 ? Math.floor(daysRaw) : 0;

  document.getElementById("previewKeyTxt").textContent = custom || `${prefix}-XXXX-XXXX-XXXX`;
  document.getElementById("previewDaysTxt").textContent = days === 0 ? "Permanente" : `${days} día(s)`;
  document.getElementById("previewCountTxt").textContent = custom ? "1 clave manual" : `${count} clave(s)`;

  for (const chip of document.querySelectorAll("[data-days]")) {
    chip.classList.toggle("active", Number(chip.dataset.days) === days);
  }
}

function renderRecentCreated() {
  const wrap = document.getElementById("recentCreatedWrap");
  const listEl = document.getElementById("recentCreatedList");
  const copyAllBtn = document.getElementById("btnCopyAllCreated");
  const copyDeliveryBtn = document.getElementById("btnCopyDeliveryCreated");
  if (!lastCreated.length) {
    wrap.classList.add("hidden");
    copyAllBtn.classList.add("hidden");
    copyDeliveryBtn.classList.add("hidden");
    listEl.replaceChildren();
    return;
  }
  wrap.classList.remove("hidden");
  copyAllBtn.classList.toggle("hidden", lastCreated.length < 2);
  copyDeliveryBtn.classList.remove("hidden");
  listEl.replaceChildren();
  for (const c of lastCreated) {
    const item = document.createElement("div");
    item.className = "created-item";

    const info = document.createElement("div");
    info.style.minWidth = "0";
    const kTxt = document.createElement("div");
    kTxt.className = "created-key-txt mono";
    kTxt.textContent = c.key;
    const meta = document.createElement("div");
    meta.className = "created-meta";
    meta.textContent = `Vigencia: ${fmtDate(c.expiresAt)}`;
    info.appendChild(kTxt);
    info.appendChild(meta);

    const cpBtn = makeBtn("Copiar", "btn-primary btn-sm", (e) => copyKey(c.key, "actionMsg", e.currentTarget));
    item.appendChild(info);
    item.appendChild(cpBtn);
    listEl.appendChild(item);
  }
}

function renderAll() {
  const licenses = state.licenses || [];
  const resellers = state.resellers || [];
  const q = (document.getElementById("searchInput").value || "").trim().toLowerCase();

  const list = licenses.filter((l) => {
    const expired = l.expiresAt !== "permanente" && Date.parse(l.expiresAt) <= Date.now();
    if (activeFilter === "free" && (l.banned || expired || l.hwid)) return false;
    if (activeFilter === "used" && (l.banned || expired || !l.hwid)) return false;
    if (activeFilter === "expired" && !expired) return false;
    if (activeFilter === "banned" && !l.banned) return false;
    if (!q) return true;
    return (
      l.key.toLowerCase().includes(q) ||
      (l.hwid || "").toLowerCase().includes(q) ||
      (l.note || "").toLowerCase().includes(q) ||
      (l.createdBy || "").toLowerCase().includes(q)
    );
  });

  const usedCount = licenses.filter((l) => l.hwid || l.usedAt).length;
  document.getElementById("kpiActive").textContent = String(state.activeUsers || 0);
  document.getElementById("activeUsersBadge").textContent = `${state.activeUsers || 0} en línea`;
  document.getElementById("kpiTotal").textContent = String(licenses.length);
  document.getElementById("kpiUsed").textContent = String(usedCount);
  document.getElementById("kpiFree").textContent = String(licenses.length - usedCount);
  document.getElementById("navLicCount").textContent = String(licenses.length);
  document.getElementById("navResCount").textContent = String(resellers.length);

  document.getElementById("licFilterInfo").textContent = q || activeFilter !== "all"
    ? `Mostrando ${list.length} de ${licenses.length} licencia(s)`
    : `Total: ${licenses.length} licencia(s)`;

  const licBody = document.getElementById("licBody");
  licBody.replaceChildren();
  if (!list.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.style.color = "var(--text-muted)";
    td.style.textAlign = "center";
    td.style.padding = "28px 14px";
    td.textContent = q || activeFilter !== "all"
      ? "No hay licencias que coincidan con el filtro actual."
      : "No hay licencias creadas todavía.";
    tr.appendChild(td);
    licBody.appendChild(tr);
  } else {
    for (const l of list) {
      const expired = l.expiresAt !== "permanente" && Date.parse(l.expiresAt) <= Date.now();
      const tr = document.createElement("tr");

      tr.appendChild(makeCell(l.key, "mono", "Clave"));

      const tdBadge = document.createElement("td");
      tdBadge.setAttribute("data-label", "Estado");
      const pill = document.createElement("span");
      pill.className = "pill " + (l.banned ? "pill-bad" : expired ? "pill-warn" : l.hwid ? "pill-used" : "pill-ok");
      pill.textContent = l.banned ? "Bloqueada" : expired ? "Expirada" : l.hwid ? "En uso" : "Libre";
      tdBadge.appendChild(pill);
      tr.appendChild(tdBadge);

      tr.appendChild(makeCell(fmtDate(l.expiresAt), "", "Expira"));

      const tdDev = document.createElement("td");
      tdDev.setAttribute("data-label", "Dispositivo");
      if (l.hwid) {
        tdDev.textContent = `${l.iosModel || "iOS"} ${l.iosVersion || ""}`.trim();
        const sub = document.createElement("div");
        sub.className = "muted-sub mono";
        sub.textContent = `${l.hwid.slice(0, 14)}...`;
        tdDev.appendChild(sub);
      } else {
        tdDev.style.color = "var(--text-muted)";
        tdDev.textContent = "Sin vincular";
      }
      tr.appendChild(tdDev);

      tr.appendChild(makeCell(l.createdBy || "David", "", "Creada por"));
      tr.appendChild(makeCell(l.note || "-", "", "Nota"));

      const tdAct = document.createElement("td");
      tdAct.setAttribute("data-label", "Acciones");
      const row = document.createElement("div");
      row.className = "row";
      row.style.gap = "6px";
      row.appendChild(makeBtn("Copiar", "btn-secondary btn-sm", (e) => copyKey(l.key, "licActionMsg", e.currentTarget)));
      row.appendChild(makeBtn("Reset", "btn-warn btn-sm", () => resetLic(l.key)));
      row.appendChild(makeBtn(l.banned ? "Desbanear" : "Ban", "btn-secondary btn-sm", () => banLic(l.key)));
      row.appendChild(makeBtn("Eliminar", "btn-danger btn-sm", () => delLic(l.key)));
      tdAct.appendChild(row);
      tr.appendChild(tdAct);

      licBody.appendChild(tr);
    }
  }

  const resBody = document.getElementById("resBody");
  resBody.replaceChildren();
  if (!resellers.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.style.color = "var(--text-muted)";
    td.style.textAlign = "center";
    td.style.padding = "24px 14px";
    td.textContent = "No hay sub-resellers registrados.";
    tr.appendChild(td);
    resBody.appendChild(tr);
  } else {
    for (const r of resellers) {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(r.username, "mono", "Usuario"));

      const tdSt = document.createElement("td");
      tdSt.setAttribute("data-label", "Estado");
      const pill = document.createElement("span");
      pill.className = "pill " + (r.active ? "pill-ok" : "pill-bad");
      pill.textContent = r.active ? "Activo" : "Pausado";
      tdSt.appendChild(pill);
      tr.appendChild(tdSt);

      tr.appendChild(makeCell(String(r.licenseCount || 0), "", "Claves"));
      tr.appendChild(makeCell(r.note || "-", "", "Nota"));
      tr.appendChild(makeCell(fmtDate(r.createdAt), "", "Alta"));

      const tdAct = document.createElement("td");
      tdAct.setAttribute("data-label", "Acciones");
      const row = document.createElement("div");
      row.className = "row";
      row.style.gap = "6px";
      row.appendChild(makeBtn(r.active ? "Pausar" : "Activar", "btn-warn btn-sm", () => toggleReseller(r.username)));
      row.appendChild(makeBtn("Eliminar", "btn-danger btn-sm", () => deleteReseller(r.username)));
      tdAct.appendChild(row);
      tr.appendChild(tdAct);

      resBody.appendChild(tr);
    }
  }

  const logBody = document.getElementById("logBody");
  logBody.replaceChildren();
  if (!(state.logs || []).length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.style.color = "var(--text-muted)";
    td.style.textAlign = "center";
    td.style.padding = "24px 14px";
    td.textContent = "Sin registros recientes.";
    tr.appendChild(td);
    logBody.appendChild(tr);
  } else {
    for (const x of state.logs || []) {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(new Date(x.at).toLocaleTimeString("es-MX"), "mono", "Hora"));
      tr.appendChild(makeCell(x.event, "", "Evento"));

      const tdSt = document.createElement("td");
      tdSt.setAttribute("data-label", "Resultado");
      const sp = document.createElement("span");
      const ok = x.status === "VALIDA" || x.status === "OK" || x.status === "ACTIVO";
      sp.className = "pill " + (ok ? "pill-ok" : x.status === "RESET" ? "pill-warn" : "pill-bad");
      sp.textContent = x.status;
      tdSt.appendChild(sp);
      tr.appendChild(tdSt);

      tr.appendChild(makeCell(x.key || "-", "mono", "Clave / Usuario"));
      tr.appendChild(makeCell(`${x.iosModel || "-"} ${x.iosVersion || ""}`.trim(), "", "Dispositivo"));
      tr.appendChild(makeCell(x.ip || "-", "mono", "IP"));
      logBody.appendChild(tr);
    }
  }

  renderRecentCreated();
  renderCommunications();
  renderVipAdmin();
}

function isSafeLink(u) {
  return typeof u === "string" && (u.startsWith("https://") || u.startsWith("itms-services://"));
}

function setLoginMode(mode) {
  const isVip = mode === "vip";
  document.getElementById("modeAdminBtn").classList.toggle("active", !isVip);
  document.getElementById("modeVipBtn").classList.toggle("active", isVip);
  document.getElementById("adminLoginPanel").classList.toggle("hidden", isVip);
  document.getElementById("vipGatePanel").classList.toggle("hidden", !isVip);
}

function renderVipPortal(data, usedKey) {
  const vip = data.vip || {};
  document.getElementById("vipValidBadge").textContent = `Licencia válida · Vigencia: ${fmtDate(data.expiresAt)}`;
  const keyTxt = String(usedKey || document.getElementById("vipKeyInput").value || "").trim().toUpperCase();
  const vipKeyEl = document.getElementById("vipUnlockedKey");
  if (vipKeyEl) vipKeyEl.textContent = keyTxt || "-";

  const certA = document.getElementById("vipCertLink");
  certA.href = isSafeLink(vip.certUrl) ? vip.certUrl : "#";

  const ipaA = document.getElementById("vipIpaLink");
  ipaA.href = isSafeLink(vip.ipaUrl) ? vip.ipaUrl : "#";

  const list = vip.esignList || [];
  document.getElementById("vipEsignCount").textContent = String(list.length);
  const grid = document.getElementById("vipEsignGrid");
  grid.replaceChildren();
  for (const item of list) {
    const card = document.createElement("div");
    card.className = "vip-item";

    const info = document.createElement("div");
    const nm = document.createElement("div");
    nm.className = "vip-item-name";
    nm.textContent = item.name || "ESign";
    const sub = document.createElement("div");
    sub.className = "vip-item-sub";
    sub.textContent = `Cert: ${item.cert || "Enterprise"}`;
    info.appendChild(nm);
    info.appendChild(sub);

    const a = document.createElement("a");
    a.className = "vip-dl-btn";
    a.textContent = "Descargar / Instalar";
    a.href = isSafeLink(item.url) ? item.url : "#";
    if (a.href.startsWith("https://")) {
      a.target = "_blank";
      a.rel = "noopener";
    }

    card.appendChild(info);
    card.appendChild(a);
    grid.appendChild(card);
  }
}

function renderVipAdmin() {
  const vip = state.vip;
  if (!vip) return;
  const certInp = document.getElementById("adminCertUrlInput");
  const ipaInp = document.getElementById("adminIpaUrlInput");
  if (document.activeElement !== certInp) certInp.value = vip.certUrl || "";
  if (document.activeElement !== ipaInp) ipaInp.value = vip.ipaUrl || "";
  const testCert = document.getElementById("adminTestCertBtn");
  const testIpa = document.getElementById("adminTestIpaBtn");
  if (testCert) testCert.href = isSafeLink(vip.certUrl) ? vip.certUrl : "#";
  if (testIpa) testIpa.href = isSafeLink(vip.ipaUrl) ? vip.ipaUrl : "#";

  const tbody = document.getElementById("vipAdminEsignBody");
  tbody.replaceChildren();
  for (const item of vip.esignList || []) {
    const tr = document.createElement("tr");
    tr.appendChild(makeCell(item.name || "ESign", "", "Nombre"));
    tr.appendChild(makeCell(item.cert || "-", "", "Certificado"));
    const td = document.createElement("td");
    td.setAttribute("data-label", "Acción");
    const row = document.createElement("div");
    row.className = "row";
    row.style.gap = "6px";
    const dl = document.createElement("a");
    dl.className = "btn-secondary btn-sm";
    dl.style.textDecoration = "none";
    dl.textContent = "Descargar";
    dl.href = isSafeLink(item.url) ? item.url : "#";
    if (dl.href.startsWith("https://")) {
      dl.target = "_blank";
      dl.rel = "noopener";
    }
    row.appendChild(dl);
    row.appendChild(makeBtn("Eliminar", "btn-danger btn-sm", () => deleteVipEsign(item.id)));
    td.appendChild(row);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function fmtExactMinute(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("es-MX", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderCommunications() {
  const isAdmin = !state.user || state.user.role === "admin";
  const announcements = state.announcements || [];
  const chat = state.chat || [];
  const lastSeen = getLastSeenAnnAt();

  const unreadList = announcements.filter((a) => !lastSeen || a.at > lastSeen);
  const unreadCount = unreadList.length;

  const navUnread = document.getElementById("navAnnUnread");
  const topBadge = document.getElementById("notifUnreadBadge");
  const bellBtn = document.getElementById("notifBellBtn");
  navUnread.textContent = String(unreadCount);
  navUnread.classList.toggle("hidden", unreadCount === 0);
  topBadge.textContent = String(unreadCount);
  topBadge.classList.toggle("hidden", unreadCount === 0);
  bellBtn.classList.toggle("has-unread", unreadCount > 0);
  document.getElementById("navChatCount").textContent = String(chat.length);

  const banner = document.getElementById("latestAnnBanner");
  if (unreadCount > 0 && activeTab !== "announcements") {
    const top = unreadList[0];
    document.getElementById("bannerAnnTitle").textContent = `📢 ${top.title} (${top.author || "Admin"})`;
    document.getElementById("bannerAnnMsg").textContent = top.message;
    document.getElementById("bannerAnnTime").textContent = `Enviado: ${fmtExactMinute(top.at)}`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }

  const annList = document.getElementById("annList");
  annList.replaceChildren();
  if (!announcements.length) {
    const empty = document.createElement("div");
    empty.style.color = "var(--text-muted)";
    empty.style.fontSize = "13px";
    empty.style.padding = "18px 0";
    empty.textContent = "No hay anuncios publicados todavía.";
    annList.appendChild(empty);
  } else {
    for (const a of announcements) {
      const isUnread = !lastSeen || a.at > lastSeen;
      const box = document.createElement("div");
      box.className = "ann-item" + (isUnread ? " unread" : "");

      const head = document.createElement("div");
      head.className = "ann-head";

      const title = document.createElement("div");
      title.className = "ann-title";
      title.textContent = a.title || "Actualización";

      const metaWrap = document.createElement("div");
      metaWrap.className = "row";
      const meta = document.createElement("span");
      meta.className = "ann-meta";
      meta.textContent = `${a.author || "David"} · ${fmtExactMinute(a.at)}`;
      metaWrap.appendChild(meta);

      if (isUnread) {
        const badge = document.createElement("span");
        badge.className = "pill pill-used";
        badge.textContent = "NUEVO";
        metaWrap.appendChild(badge);
      }
      if (isAdmin) {
        metaWrap.appendChild(makeBtn("Eliminar", "btn-danger btn-sm", () => deleteAnnouncement(a.id)));
      }

      head.appendChild(title);
      head.appendChild(metaWrap);

      const body = document.createElement("div");
      body.className = "ann-body";
      body.textContent = a.message;

      box.appendChild(head);
      box.appendChild(body);
      annList.appendChild(box);
    }
  }

  const chatBox = document.getElementById("chatBox");
  const nearBottom = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 60;
  chatBox.replaceChildren();
  if (!chat.length) {
    const empty = document.createElement("div");
    empty.style.color = "var(--text-muted)";
    empty.style.fontSize = "13px";
    empty.style.textAlign = "center";
    empty.style.margin = "auto 0";
    empty.textContent = "Aún no hay mensajes. ¡Escribe el primero para iniciar la conversación!";
    chatBox.appendChild(empty);
  } else {
    for (const m of chat) {
      const item = document.createElement("div");
      const fromAdm = m.role === "admin";
      item.className = "chat-msg" + (fromAdm ? " from-admin" : "");

      const head = document.createElement("div");
      head.className = "chat-msg-head";

      const left = document.createElement("span");
      left.className = "chat-author";
      const avData = state.avatars?.[m.author];
      if (isSafeImageDataUrl(avData)) {
        const avImg = document.createElement("img");
        avImg.className = "chat-avatar";
        avImg.src = avData;
        avImg.alt = m.author || "";
        left.appendChild(avImg);
      }
      const authorTxt = document.createElement("span");
      authorTxt.textContent = m.author || "Usuario";
      left.appendChild(authorTxt);

      const tag = document.createElement("span");
      tag.className = "role-tag " + (fromAdm ? "role-admin" : "role-reseller");
      tag.textContent = fromAdm ? "Admin" : "Sub-Reseller";
      left.appendChild(tag);

      const right = document.createElement("span");
      right.className = "row";
      const tm = document.createElement("span");
      tm.className = "chat-time mono";
      tm.textContent = fmtExactMinute(m.at);
      right.appendChild(tm);
      if (isAdmin) {
        right.appendChild(makeBtn("✕", "btn-danger btn-sm", () => deleteChatMsg(m.id)));
      }

      head.appendChild(left);
      head.appendChild(right);

      const txt = document.createElement("div");
      txt.className = "chat-text";
      txt.textContent = m.message;

      item.appendChild(head);
      item.appendChild(txt);
      chatBox.appendChild(item);
    }
  }
  if (nearBottom) chatBox.scrollTop = chatBox.scrollHeight;
}

async function createLicenses() {
  const daysVal = Number(document.getElementById("daysInput").value);
  if (Number.isNaN(daysVal) || daysVal < 0) {
    return setMsg("Ingresa un número válido de días (0 = Permanente).", "actionMsg");
  }
  const r = await api("/api/admin/licenses/create", {
    prefix: document.getElementById("prefixInput").value,
    count: Number(document.getElementById("countInput").value),
    days: daysVal,
    customKey: document.getElementById("customKeyInput").value,
    note: document.getElementById("noteInput").value,
  });
  if (!r.ok) return setMsg(r.error || "Error al crear", "actionMsg");
  document.getElementById("customKeyInput").value = "";
  lastCreated = r.created || [];
  updatePreview();
  setMsg(`Generada(s) sin duplicados: ${lastCreated.length} licencia(s).`, "actionMsg");
  await refresh();
}

async function resetLic(key) {
  const r = await api("/api/admin/licenses/reset", { key });
  if (r.ok) {
    setMsg(`HWID reseteado para ${key}`, "licActionMsg");
    await refresh();
  }
}

async function banLic(key) {
  const r = await api("/api/admin/licenses/toggle-ban", { key });
  if (r.ok) {
    setMsg(`Estado actualizado para ${key}`, "licActionMsg");
    await refresh();
  }
}

async function delLic(key) {
  const r = await api("/api/admin/licenses/delete", { key });
  if (r.ok) {
    setMsg(`Eliminada ${key}`, "licActionMsg");
    await refresh();
  }
}

async function purgeUsed() {
  const r = await api("/api/admin/licenses/purge-used", { includeExpired: true });
  if (r.ok) {
    setMsg(`Se eliminaron ${r.removed} licencia(s) usadas/expiradas.`, "licActionMsg");
    await refresh();
  }
}

async function deleteAllLicenses() {
  if (!confirm("¿Seguro que quieres BORRAR TODAS las licencias, sesiones activas y registros? Esta acción no se puede deshacer.")) {
    return;
  }
  const r = await api("/api/admin/licenses/delete-all", {});
  if (!r.ok) return setMsg(r.error || "No se pudo borrar todo", "licActionMsg");
  lastCreated = [];
  setMsg(`Se borraron TODAS las licencias (${r.removed}) y registros.`, "licActionMsg");
  await refresh();
}

async function createReseller() {
  const username = document.getElementById("resUserInput").value;
  const password = document.getElementById("resPassInput").value;
  const note = document.getElementById("resNoteInput").value;
  const r = await api("/api/admin/resellers/create", { username, password, note });
  if (!r.ok) return setMsg(r.error || "Error al crear sub-reseller", "resMsg");
  document.getElementById("resUserInput").value = "";
  document.getElementById("resPassInput").value = "";
  document.getElementById("resNoteInput").value = "";
  setMsg(`Sub-reseller "${r.reseller.username}" creado y activo.`, "resMsg");
  await refresh();
}

async function toggleReseller(username) {
  const r = await api("/api/admin/resellers/toggle", { username });
  if (r.ok) {
    setMsg(`Sub-reseller ${username}: ${r.active ? "Activo" : "Pausado"}`, "resMsg");
    await refresh();
  }
}

async function deleteReseller(username) {
  if (!confirm(`¿Eliminar al sub-reseller "${username}"?`)) return;
  const r = await api("/api/admin/resellers/delete", { username });
  if (r.ok) {
    setMsg(`Sub-reseller "${username}" eliminado.`, "resMsg");
    await refresh();
  }
}

async function publishAnnouncement() {
  const title = document.getElementById("annTitleInput").value;
  const message = document.getElementById("annMsgInput").value;
  const r = await api("/api/admin/announcements/create", { title, message });
  if (!r.ok) return setMsg(r.error || "No se pudo publicar", "annFormMsg");
  document.getElementById("annTitleInput").value = "";
  document.getElementById("annMsgInput").value = "";
  setMsg("Anuncio publicado y enviado a todos.", "annFormMsg");
  await refresh();
  markAnnouncementsRead();
}

async function deleteAnnouncement(id) {
  const r = await api("/api/admin/announcements/delete", { id });
  if (r.ok) await refresh();
}

async function sendChatMessage() {
  const input = document.getElementById("chatInput");
  const message = input.value;
  if (!message.trim()) return;
  const r = await api("/api/admin/chat/send", { message });
  if (!r.ok) return setMsg(r.error || "No se pudo enviar", "chatMsgToast");
  input.value = "";
  setMsg("", "chatMsgToast");
  await refresh();
  const box = document.getElementById("chatBox");
  box.scrollTop = box.scrollHeight;
}

async function deleteChatMsg(id) {
  const r = await api("/api/admin/chat/delete", { id });
  if (r.ok) await refresh();
}

async function clearAllChat() {
  if (!confirm("¿Vaciar todo el chat global?")) return;
  const r = await api("/api/admin/chat/clear", {});
  if (r.ok) await refresh();
}

async function unlockVipPortal() {
  const key = document.getElementById("vipKeyInput").value;
  const r = await api("/api/vip/unlock", { key });
  if (!r.ok) {
    document.getElementById("vipGateErr").textContent = r.error || "Licencia inválida";
    return;
  }
  document.getElementById("vipGateErr").textContent = "";
  renderVipPortal(r, key);
  document.getElementById("loginView").classList.add("hidden");
  document.getElementById("vipView").classList.remove("hidden");
}

async function saveVipUrls() {
  const certUrl = document.getElementById("adminCertUrlInput").value;
  const ipaUrl = document.getElementById("adminIpaUrlInput").value;
  const r = await api("/api/admin/vip/save", { certUrl, ipaUrl });
  if (!r.ok) return setMsg(r.error || "Error al guardar", "vipAdminMsg");
  setMsg("Enlaces de Descargas VIP guardados.", "vipAdminMsg");
  await refresh();
}

async function addVipEsign() {
  const name = document.getElementById("newEsignName").value;
  const cert = document.getElementById("newEsignCert").value;
  const url = document.getElementById("newEsignUrl").value;
  const r = await api("/api/admin/vip/esign/add", { name, cert, url });
  if (!r.ok) return setMsg(r.error || "No se pudo agregar", "vipAdminMsg");
  document.getElementById("newEsignName").value = "";
  document.getElementById("newEsignCert").value = "";
  document.getElementById("newEsignUrl").value = "";
  setMsg("ESign agregado a Descargas VIP.", "vipAdminMsg");
  await refresh();
}

async function deleteVipEsign(id) {
  const r = await api("/api/admin/vip/esign/delete", { id });
  if (r.ok) await refresh();
}

function resizeAvatarToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Formato de imagen inválido"));
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

async function handleAvatarPicked(file) {
  if (!file) return;
  setMsg("Subiendo foto...", "avatarToast");
  try {
    const dataUrl = await resizeAvatarToDataUrl(file);
    const r = await api("/api/admin/profile/avatar", { avatarDataUrl: dataUrl });
    if (!r.ok) return setMsg(r.error || "No se pudo subir", "avatarToast");
    state.avatarUrl = r.avatarUrl || "";
    state.avatars = r.avatars || state.avatars || {};
    renderUserAvatar();
    renderCommunications();
    setMsg("Foto guardada.", "avatarToast");
  } catch (err) {
    setMsg(err.message || "Imagen inválida", "avatarToast");
  }
}

async function clearUserAvatar() {
  const r = await api("/api/admin/profile/avatar", { avatarDataUrl: "" });
  if (!r.ok) return setMsg(r.error || "Error", "avatarToast");
  state.avatarUrl = "";
  state.avatars = r.avatars || state.avatars || {};
  renderUserAvatar();
  renderCommunications();
  setMsg("Foto quitada.", "avatarToast");
}

document.getElementById("btnLogin").addEventListener("click", adminLogin);
document.getElementById("btnTogglePass")?.addEventListener("click", () => {
  const inp = document.getElementById("adminPass");
  const btn = document.getElementById("btnTogglePass");
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  btn.textContent = show ? "Ocultar" : "Ver";
});
document.getElementById("adminPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") adminLogin();
});
document.getElementById("btnLogout").addEventListener("click", adminLogout);
document.getElementById("btnCreate").addEventListener("click", createLicenses);
document.getElementById("btnPurge").addEventListener("click", purgeUsed);
document.getElementById("btnDeleteAll").addEventListener("click", deleteAllLicenses);
document.getElementById("btnCreateReseller").addEventListener("click", createReseller);
document.getElementById("btnSendAnn").addEventListener("click", publishAnnouncement);
document.getElementById("btnMarkAnnRead").addEventListener("click", markAnnouncementsRead);
document.getElementById("notifBellBtn").addEventListener("click", () => switchTab("announcements"));
document.getElementById("btnBannerView").addEventListener("click", () => switchTab("announcements"));
document.getElementById("btnBannerDismiss").addEventListener("click", markAnnouncementsRead);
document.getElementById("btnSendChat").addEventListener("click", sendChatMessage);
document.getElementById("btnClearChat").addEventListener("click", clearAllChat);
document.getElementById("modeAdminBtn").addEventListener("click", () => {
  setLoginMode("admin");
  refresh();
});
document.getElementById("modeVipBtn").addEventListener("click", () => setLoginMode("vip"));
document.getElementById("btnVipPaste").addEventListener("click", async () => {
  const inp = document.getElementById("vipKeyInput");
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      const txt = await navigator.clipboard.readText();
      if (txt) {
        inp.value = txt.trim();
        return;
      }
    }
  } catch {
    // Algunos navegadores móviles requieren pegar manual en el campo
  }
  inp.focus();
});
document.getElementById("btnVipCopyKey").addEventListener("click", async (e) => {
  const txt = document.getElementById("vipUnlockedKey").textContent || "";
  if (await copyTextSafe(txt)) {
    flashCopied(e.currentTarget, "✓ Copiada");
  }
});
document.getElementById("btnVipUnlock").addEventListener("click", unlockVipPortal);
document.getElementById("vipKeyInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") unlockVipPortal();
});
document.getElementById("btnVipExit").addEventListener("click", () => {
  document.getElementById("vipView").classList.add("hidden");
  document.getElementById("loginView").classList.remove("hidden");
});
document.getElementById("btnSaveVipUrls").addEventListener("click", saveVipUrls);
document.getElementById("btnAddEsign").addEventListener("click", addVipEsign);
const avatarInput = document.getElementById("avatarFileInput");
document.getElementById("btnPickAvatar").addEventListener("click", () => avatarInput.click());
document.getElementById("userAvatar").addEventListener("click", () => avatarInput.click());
document.getElementById("btnClearAvatar").addEventListener("click", clearUserAvatar);
avatarInput.addEventListener("change", () => {
  const f = avatarInput.files?.[0];
  avatarInput.value = "";
  handleAvatarPicked(f);
});
document.getElementById("chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChatMessage();
});
document.getElementById("searchInput").addEventListener("input", renderAll);
document.getElementById("btnClearSearch").addEventListener("click", () => {
  document.getElementById("searchInput").value = "";
  renderAll();
});
document.getElementById("btnCopyAllCreated").addEventListener("click", async (e) => {
  const txt = lastCreated.map((c) => c.key).join("\n");
  if (await copyTextSafe(txt)) {
    flashCopied(e.currentTarget, "✓ Copiadas");
    setMsg(`Copiadas ${lastCreated.length} clave(s).`, "actionMsg");
  }
});
document.getElementById("btnCopyDeliveryCreated").addEventListener("click", async (e) => {
  const vipUrl = `${window.location.origin}/vip`;
  const keysTxt = lastCreated.map((c) => `• ${c.key} (${fmtDate(c.expiresAt)})`).join("\n");
  const msg = `Global External · Acceso VIP\n\nLicencia:\n${keysTxt}\n\nDescarga certificado, IPA y ESign aquí:\n${vipUrl}`;
  if (await copyTextSafe(msg)) {
    flashCopied(e.currentTarget, "✓ Entrega copiada");
    setMsg("Mensaje de entrega VIP copiado para enviar.", "actionMsg");
  }
});

for (const id of ["prefixInput", "countInput", "daysInput", "customKeyInput"]) {
  document.getElementById(id).addEventListener("input", updatePreview);
}
for (const btn of document.querySelectorAll(".nav-btn")) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}
for (const chip of document.querySelectorAll("[data-days]")) {
  chip.addEventListener("click", () => {
    document.getElementById("daysInput").value = chip.dataset.days;
    updatePreview();
  });
}
for (const fbtn of document.querySelectorAll("[data-filter]")) {
  fbtn.addEventListener("click", () => {
    activeFilter = fbtn.dataset.filter;
    for (const x of document.querySelectorAll("[data-filter]")) {
      x.classList.toggle("active", x.dataset.filter === activeFilter);
    }
    renderAll();
  });
}

const isVipRoute = window.location.pathname === "/vip" || window.location.hash === "#vip";
updatePreview();
if (isVipRoute) {
  setLoginMode("vip");
} else {
  refresh();
}
setInterval(() => {
  if (!document.getElementById("appView").classList.contains("hidden")) refresh();
}, 5000);
