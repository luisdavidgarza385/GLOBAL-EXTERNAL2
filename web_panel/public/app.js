let state = { licenses: [], logs: [], activeUsers: 0 };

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

async function adminLogin() {
  const password = document.getElementById("adminPass").value;
  const r = await api("/api/admin/login", { password });
  if (!r.ok) {
    document.getElementById("loginErr").textContent = r.error || "Error";
    return;
  }
  document.getElementById("adminPass").value = "";
  document.getElementById("loginErr").textContent = "";
  document.getElementById("loginView").classList.add("hidden");
  document.getElementById("appView").classList.remove("hidden");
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
  renderTables();
}

function fmtDate(d) {
  if (!d || d === "permanente") return "Permanente";
  return new Date(d).toLocaleString("es-MX");
}

function makeBtn(label, cls, onClick) {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function makeCell(text, cls) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  td.textContent = text;
  return td;
}

function renderTables() {
  const q = (document.getElementById("searchInput").value || "").toLowerCase();
  const list = state.licenses.filter(
    (l) =>
      l.key.toLowerCase().includes(q) ||
      (l.hwid || "").toLowerCase().includes(q) ||
      (l.note || "").toLowerCase().includes(q)
  );

  const usedCount = state.licenses.filter((l) => l.hwid || l.usedAt).length;
  document.getElementById("kpiActive").textContent = String(state.activeUsers);
  document.getElementById("activeUsersBadge").textContent = `${state.activeUsers} usuario(s) en línea`;
  document.getElementById("kpiTotal").textContent = String(state.licenses.length);
  document.getElementById("kpiUsed").textContent = String(usedCount);
  document.getElementById("kpiFree").textContent = String(state.licenses.length - usedCount);

  const licBody = document.getElementById("licBody");
  licBody.replaceChildren();
  for (const l of list) {
    const expired = l.expiresAt !== "permanente" && Date.parse(l.expiresAt) <= Date.now();
    const tr = document.createElement("tr");

    tr.appendChild(makeCell(l.key, "mono"));

    const tdBadge = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pill " + (l.banned ? "pill-bad" : expired ? "pill-warn" : l.hwid ? "pill-used" : "pill-ok");
    pill.textContent = l.banned ? "Bloqueada" : expired ? "Expirada" : l.hwid ? "En uso" : "Libre";
    tdBadge.appendChild(pill);
    tr.appendChild(tdBadge);

    tr.appendChild(makeCell(fmtDate(l.expiresAt)));

    const tdDev = document.createElement("td");
    if (l.hwid) {
      tdDev.textContent = `${l.iosModel || "iOS"} ${l.iosVersion || ""} `;
      const sub = document.createElement("div");
      sub.className = "mono";
      sub.style.fontSize = "11px";
      sub.style.color = "var(--muted)";
      sub.textContent = `${l.hwid.slice(0, 14)}...`;
      tdDev.appendChild(sub);
    } else {
      tdDev.textContent = "Sin vincular";
    }
    tr.appendChild(tdDev);

    tr.appendChild(makeCell(l.note || "-"));

    const tdAct = document.createElement("td");
    const row = document.createElement("div");
    row.className = "row";
    row.style.gap = "6px";
    row.appendChild(makeBtn("Copiar", "btn-ghost", () => copyKey(l.key)));
    row.appendChild(makeBtn("Reset", "btn-warn", () => resetLic(l.key)));
    row.appendChild(makeBtn(l.banned ? "Desbanear" : "Ban", "btn-ghost", () => banLic(l.key)));
    row.appendChild(makeBtn("Eliminar", "btn-danger", () => delLic(l.key)));
    tdAct.appendChild(row);
    tr.appendChild(tdAct);

    licBody.appendChild(tr);
  }

  const logBody = document.getElementById("logBody");
  logBody.replaceChildren();
  for (const x of state.logs || []) {
    const tr = document.createElement("tr");
    tr.appendChild(makeCell(new Date(x.at).toLocaleTimeString("es-MX")));
    tr.appendChild(makeCell(x.event));

    const tdSt = document.createElement("td");
    const sp = document.createElement("span");
    const ok = x.status === "VALIDA" || x.status === "OK";
    sp.className = "pill " + (ok ? "pill-ok" : x.status === "RESET" ? "pill-warn" : "pill-bad");
    sp.textContent = x.status;
    tdSt.appendChild(sp);
    tr.appendChild(tdSt);

    tr.appendChild(makeCell(x.key || "-", "mono"));
    tr.appendChild(makeCell(`${x.iosModel || "-"} ${x.iosVersion || ""}`));
    tr.appendChild(makeCell(x.ip || "-", "mono"));
    logBody.appendChild(tr);
  }
}

function setMsg(txt) {
  document.getElementById("actionMsg").textContent = txt;
}
function copyKey(k) {
  navigator.clipboard?.writeText(k);
  setMsg(`Copiada: ${k}`);
}

async function createLicenses() {
  const r = await api("/api/admin/licenses/create", {
    prefix: document.getElementById("prefixInput").value,
    count: Number(document.getElementById("countInput").value),
    days: Number(document.getElementById("daysInput").value),
    customKey: document.getElementById("customKeyInput").value,
    note: document.getElementById("noteInput").value,
  });
  if (!r.ok) return setMsg(r.error || "Error al crear");
  document.getElementById("customKeyInput").value = "";
  setMsg(`Creada(s): ${r.created.map((c) => c.key).join(", ")}`);
  await refresh();
}

async function resetLic(key) {
  const r = await api("/api/admin/licenses/reset", { key });
  if (r.ok) {
    setMsg(`HWID reseteado para ${key}`);
    await refresh();
  }
}

async function banLic(key) {
  const r = await api("/api/admin/licenses/toggle-ban", { key });
  if (r.ok) {
    setMsg(`Estado actualizado para ${key}`);
    await refresh();
  }
}

async function delLic(key) {
  const r = await api("/api/admin/licenses/delete", { key });
  if (r.ok) {
    setMsg(`Eliminada ${key}`);
    await refresh();
  }
}

async function purgeUsed() {
  const r = await api("/api/admin/licenses/purge-used", { includeExpired: true });
  if (r.ok) {
    setMsg(`Se eliminaron ${r.removed} licencia(s) usadas/expiradas.`);
    await refresh();
  }
}

document.getElementById("btnLogin").addEventListener("click", adminLogin);
document.getElementById("adminPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") adminLogin();
});
document.getElementById("btnLogout").addEventListener("click", adminLogout);
document.getElementById("btnCreate").addEventListener("click", createLicenses);
document.getElementById("btnPurge").addEventListener("click", purgeUsed);
document.getElementById("searchInput").addEventListener("input", renderTables);

refresh();
setInterval(() => {
  if (!document.getElementById("appView").classList.contains("hidden")) refresh();
}, 5000);
