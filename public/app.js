const STATUS_META = {
  new_lead: { label: "New Lead", color: "var(--color-status-new)" },
  in_progress: { label: "In Progress", color: "var(--color-status-progress)" },
  qualified: { label: "Qualified", color: "var(--color-status-qualified)" },
  converted: { label: "Converted", color: "var(--color-status-converted)" },
  closed: { label: "Closed", color: "var(--color-status-closed)" },
};

let TOKEN = localStorage.getItem("threadyn_token") || "";
let leads = [];
let activePhone = null;
let activeStatusFilter = "all";
let searchTerm = "";
let authMode = "login";

const loginScreen = document.getElementById("loginScreen");
const appEl = document.getElementById("app");

function enterApp() {
  loginScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  loadLeads();
  setInterval(loadLeads, 20000);
}

async function submitAuth() {
  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;
  const businessName = document.getElementById("businessNameInput").value.trim();
  const errorEl = document.getElementById("loginError");
  errorEl.textContent = "";

  const endpoint = authMode === "signup" ? "/api/signup" : "/api/login";
  const body = authMode === "signup" ? { email, password, businessName } : { email, password };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || "Something went wrong";
      return;
    }
    TOKEN = data.token;
    localStorage.setItem("threadyn_token", TOKEN);
    enterApp();
  } catch (err) {
    errorEl.textContent = "Network error, please try again";
  }
}

document.getElementById("authSubmitBtn").addEventListener("click", submitAuth);
document.getElementById("passwordInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") submitAuth();
});

document.getElementById("authToggleLink").addEventListener("click", (e) => {
  e.preventDefault();
  authMode = authMode === "login" ? "signup" : "login";
  document.getElementById("signupExtraFields").classList.toggle("hidden", authMode !== "signup");
  document.getElementById("authSubmitBtn").textContent = authMode === "signup" ? "Create Account" : "Sign In";
  document.getElementById("authModeSub").textContent =
    authMode === "signup" ? "Create your dashboard account" : "Sign in to your dashboard";
  document.getElementById("authToggleText").textContent =
    authMode === "signup" ? "Already have an account?" : "Don't have an account?";
  document.getElementById("authToggleLink").textContent = authMode === "signup" ? "Sign in" : "Create one";
  document.getElementById("loginError").textContent = "";
});

if (TOKEN) enterApp();

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const view = btn.dataset.view;
    document.getElementById("leadsView").classList.toggle("hidden", view !== "leads");
    document.getElementById("analyticsView").classList.toggle("hidden", view !== "analytics");
    document.getElementById("callsView").classList.toggle("hidden", view !== "calls");
    document.getElementById("settingsView").classList.toggle("hidden", view !== "settings");
    if (view === "analytics") loadAnalytics();
    if (view === "calls") loadScheduledCalls();
    if (view === "settings") loadSettings();
  });
});

async function loadScheduledCalls() {
  const calls = await api("/api/scheduled-calls");
  const tbody = document.getElementById("callsTableBody");
  document.getElementById("callsEmpty").classList.toggle("hidden", calls.length > 0);

  tbody.innerHTML = calls
    .map(
      (c) => `
      <tr>
        <td>${escapeHtml(c.leadName)}</td>
        <td>${c.phone}</td>
        <td>${escapeHtml(c.day)}</td>
        <td>${escapeHtml(c.time)}</td>
        <td>
          <select data-id="${c.id}" class="call-status-select">
            <option value="pending" ${c.status === "pending" ? "selected" : ""}>Pending</option>
            <option value="confirmed" ${c.status === "confirmed" ? "selected" : ""}>Confirmed</option>
            <option value="done" ${c.status === "done" ? "selected" : ""}>Done</option>
            <option value="cancelled" ${c.status === "cancelled" ? "selected" : ""}>Cancelled</option>
          </select>
        </td>
        <td></td>
      </tr>`
    )
    .join("");

  document.querySelectorAll(".call-status-select").forEach((sel) => {
    sel.addEventListener("change", async () => {
      await api(`/api/scheduled-calls/${sel.dataset.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: sel.value }),
      });
    });
  });
}

let currentSlots = [];

async function loadSettings() {
  const settings = await api("/api/settings");
  document.getElementById("setWhatsappToken").value = settings.whatsappToken || "";
  document.getElementById("setPhoneNumberId").value = settings.phoneNumberId || "";
  document.getElementById("webhookUrlDisplay").textContent = `${location.origin}/webhook`;
  document.getElementById("setGeminiKey").value = settings.geminiApiKey || "";
  document.getElementById("setBusinessDomain").value = settings.businessDomain || "";
  document.getElementById("setBusinessName").value = settings.businessName || "";
  document.getElementById("setSystemPrompt").value = settings.aiSystemPrompt || "";
  document.getElementById("setKnowledgeBase").value = settings.knowledgeBase || "";
  document.getElementById("setQuestions").value = (settings.businessQuestions || []).join("\n");
  document.getElementById("setPreconditionUrl").value = settings.preconditionWebhookUrl || "";
  document.getElementById("setMinProfilePercent").value = settings.minProfileCompletionPercent ?? 70;
  document.getElementById("setRequireAadhar").checked = !!settings.requireAadharVerification;
  document.getElementById("setRequireSelfie").checked = !!settings.requireSelfieVerification;
  currentSlots = settings.availableSlots || [];
  renderSlots();
}

function renderSlots() {
  const el = document.getElementById("slotsList");
  if (!currentSlots.length) {
    el.innerHTML = `<p class="activity-empty">No slots added yet</p>`;
    return;
  }
  el.innerHTML = currentSlots
    .map(
      (s, i) => `
      <div class="slot-item">
        <span>${escapeHtml(s.day)} — ${escapeHtml(s.time)}</span>
        <button data-index="${i}" class="remove-slot-btn">Remove</button>
      </div>`
    )
    .join("");

  document.querySelectorAll(".remove-slot-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentSlots.splice(Number(btn.dataset.index), 1);
      renderSlots();
    });
  });
}

document.getElementById("addSlotBtn").addEventListener("click", () => {
  const day = document.getElementById("slotDayInput").value.trim();
  const time = document.getElementById("slotTimeInput").value.trim();
  if (!day || !time) return;
  currentSlots.push({ day, time });
  document.getElementById("slotDayInput").value = "";
  document.getElementById("slotTimeInput").value = "";
  renderSlots();
});

document.getElementById("saveSettingsBtn").addEventListener("click", async () => {
  const questions = document
    .getElementById("setQuestions")
    .value.split("\n")
    .map((q) => q.trim())
    .filter(Boolean);

  await api("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      whatsappToken: document.getElementById("setWhatsappToken").value,
      phoneNumberId: document.getElementById("setPhoneNumberId").value,
      geminiApiKey: document.getElementById("setGeminiKey").value,
      businessDomain: document.getElementById("setBusinessDomain").value,
      businessName: document.getElementById("setBusinessName").value,
      aiSystemPrompt: document.getElementById("setSystemPrompt").value,
      knowledgeBase: document.getElementById("setKnowledgeBase").value,
      businessQuestions: questions,
      preconditionWebhookUrl: document.getElementById("setPreconditionUrl").value,
      minProfileCompletionPercent: Number(document.getElementById("setMinProfilePercent").value) || 70,
      requireAadharVerification: document.getElementById("setRequireAadhar").checked,
      requireSelfieVerification: document.getElementById("setRequireSelfie").checked,
      availableSlots: currentSlots,
    }),
  });

  const statusEl = document.getElementById("settingsSaveStatus");
  statusEl.textContent = "Saved ✓";
  setTimeout(() => (statusEl.textContent = ""), 2000);
});

async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
      ...(options.headers || {}),
    },
  });
  if (res.status === 401) {
    localStorage.removeItem("threadyn_token");
    location.reload();
    return null;
  }
  return res.json();
}

let lastLeadsSnapshot = "";

async function loadLeads() {
  const newLeads = await api("/api/leads");
  const snapshot = JSON.stringify(newLeads);

  if (snapshot === lastLeadsSnapshot) {
    return;
  }
  lastLeadsSnapshot = snapshot;
  leads = newLeads;
  renderLeadsList();

  if (activePhone) openLead(activePhone, true);
}

function renderLeadsList() {
  const listEl = document.getElementById("leadsList");
  document.getElementById("leadCount").textContent = `${leads.length} leads`;

  const filtered = leads.filter((l) => {
    const matchesStatus = activeStatusFilter === "all" || l.status === activeStatusFilter;
    const matchesSearch =
      !searchTerm ||
      (l.name || "").toLowerCase().includes(searchTerm) ||
      l.phone.includes(searchTerm);
    return matchesStatus && matchesSearch;
  });

  listEl.innerHTML = filtered
    .map((l) => {
      const meta = STATUS_META[l.status] || STATUS_META.new_lead;
      const isActive = l.phone === activePhone ? "active" : "";
      return `
        <div class="lead-item ${isActive}" data-phone="${l.phone}">
          <div class="lead-item-top">
            <span class="lead-item-name">${l.name || "Unknown"}</span>
            <span class="status-dot" style="background:${meta.color}"></span>
          </div>
          <div class="lead-item-phone">${l.phone}</div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll(".lead-item").forEach((el) => {
    el.addEventListener("click", () => openLead(el.dataset.phone));
  });
}

document.querySelectorAll(".filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    activeStatusFilter = chip.dataset.status;
    renderLeadsList();
  });
});

let searchDebounceTimer = null;
document.getElementById("searchInput").addEventListener("input", (e) => {
  const value = e.target.value.toLowerCase();
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    searchTerm = value;
    renderLeadsList();
  }, 150);
});

let lastHistoryLength = {};
let activeSubview = "timeline"; // "timeline" | "chat"

const STAGE_ORDER = ["new_lead", "in_progress", "qualified", "converted"];

async function openLead(phone, silentRefresh = false) {
  const isSwitchingLead = activePhone !== phone;
  activePhone = phone;
  const lead = await api(`/api/leads/${phone}`);

  document.getElementById("emptyState").classList.add("hidden");
  document.getElementById("leadDetail").classList.remove("hidden");

  if (isSwitchingLead) {
    activeSubview = "timeline";
    setSubview("timeline");
  }

  if (!silentRefresh) renderLeadsList();

  const displayName = lead.name || "Unknown";
  document.getElementById("chatName").textContent = displayName;
  document.getElementById("chatPhone").textContent = lead.phone;
  document.getElementById("leadAvatar").textContent = displayName.charAt(0).toUpperCase();
  const meta = STATUS_META[lead.status] || STATUS_META.new_lead;
  const badge = document.getElementById("chatStatusBadge");
  badge.textContent = meta.label;
  badge.style.background = meta.color;

  renderStageProgress(lead.status);

  renderActivityFeed(lead.history || []);

  const history = lead.history || [];
  const msgEl = document.getElementById("chatMessages");

  if (isSwitchingLead || lastHistoryLength[phone] !== history.length) {
    lastHistoryLength[phone] = history.length;
    const wasAtBottom = msgEl.scrollTop + msgEl.clientHeight >= msgEl.scrollHeight - 40;

    const frag = document.createDocumentFragment();
    history.forEach((m) => {
      const time = new Date(m.at).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      const bubble = document.createElement("div");
      bubble.className = `bubble ${m.direction === "in" ? "bubble-in" : "bubble-out"}`;
      bubble.innerHTML = `${escapeHtml(m.text)}<div class="bubble-time">${time}</div>`;
      frag.appendChild(bubble);
    });
    msgEl.innerHTML = "";
    msgEl.appendChild(frag);

    if (isSwitchingLead || wasAtBottom) msgEl.scrollTop = msgEl.scrollHeight;
  }

  if (!silentRefresh) {
    document.getElementById("fieldName").value = lead.name || "";
    document.getElementById("fieldEmail").value = lead.email || "";
    document.getElementById("fieldStatus").value = lead.status || "new_lead";
    document.getElementById("fieldPlan").value = lead.subscriptionPlan || "";
    document.getElementById("fieldQuotation").value = lead.quotationAmount || "";
    document.getElementById("fieldTags").value = (lead.tags || []).join(", ");
    document.getElementById("fieldNotes").value = lead.notes || "";
  }

  document.getElementById("metaCreated").textContent = new Date(lead.createdAt).toLocaleDateString("en-IN");
  document.getElementById("metaLastInbound").textContent = new Date(lead.lastInboundAt).toLocaleString("en-IN");
}

function renderStageProgress(status) {
  const container = document.getElementById("stageProgress");
  const isClosed = status === "closed";
  const currentIndex = STAGE_ORDER.indexOf(status);

  container.innerHTML = STAGE_ORDER.map((stage, i) => {
    let stateClass = "";
    if (isClosed) {
      stateClass = i === 0 ? "done" : "";
    } else if (i < currentIndex) stateClass = "done";
    else if (i === currentIndex) stateClass = "current";

    const lineClass = i < currentIndex && !isClosed ? "done" : "";
    const label = STATUS_META[stage].label;
    const icon = stateClass === "done" ? "✓" : i + 1;

    return `
      <div class="stage-step ${stateClass}">
        <div class="stage-dot ${stateClass}">${icon}</div>
        <div class="stage-label">${label}</div>
        <div class="stage-line ${lineClass}"></div>
      </div>`;
  }).join("");

  if (isClosed) {
    container.innerHTML += `<div class="status-badge" style="margin-left:12px;background:${STATUS_META.closed.color}">Closed</div>`;
  }
}

function renderActivityFeed(history) {
  const feedEl = document.getElementById("activityFeed");

  if (!history.length) {
    feedEl.innerHTML = `<div class="activity-empty">Abhi koi activity nahi hai</div>`;
    return;
  }

  const items = [...history].reverse();

  feedEl.innerHTML = items
    .map((m) => {
      const time = new Date(m.at).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      const who = m.direction === "in" ? "Lead ne bheja" : "Humne bheja";
      return `
        <div class="activity-item">
          <div class="activity-marker ${m.direction}"></div>
          <div>
            <div class="activity-text"><b>${who}:</b> ${escapeHtml(m.text)}</div>
            <div class="activity-time">${time}</div>
          </div>
        </div>`;
    })
    .join("");
}

function setSubview(view) {
  activeSubview = view;
  document.querySelectorAll(".detail-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.subview === view);
  });
  document.getElementById("subviewTimeline").classList.toggle("hidden", view !== "timeline");
  document.getElementById("subviewChat").classList.toggle("hidden", view !== "chat");

  if (view === "chat") {
    const msgEl = document.getElementById("chatMessages");
    msgEl.scrollTop = msgEl.scrollHeight;
  }
}

document.querySelectorAll(".detail-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => setSubview(btn.dataset.subview));
});

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

async function sendMessage() {
  const input = document.getElementById("messageInput");
  const text = input.value.trim();
  if (!text || !activePhone) return;
  input.value = "";
  await api(`/api/leads/${activePhone}/message`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
  openLead(activePhone);
}

document.getElementById("sendBtn").addEventListener("click", sendMessage);
document.getElementById("messageInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendMessage();
});

let chartInstances = {};

const CHART_COLORS = {
  teal: "#22E37E",
  navy: "#8C6FE8",
  coral: "#F0604A",
  amber: "#E0A83C",
  purple: "#5B9DF0",
  grey: "#5A655F",
};

async function loadAnalytics() {
  const data = await api("/api/analytics");

  document.getElementById("kpiTotal").textContent = data.total;
  document.getElementById("kpiConverted").textContent = data.converted;
  document.getElementById("kpiRate").textContent = data.conversionRate + "%";
  document.getElementById("kpiRevenue").textContent = "₹" + data.totalQuotation.toLocaleString("en-IN");

  const statusLabels = Object.keys(data.statusCounts).map((s) => (STATUS_META[s] || {}).label || s);
  const statusColors = Object.keys(data.statusCounts).map((s) => (STATUS_META[s] || {}).color || CHART_COLORS.grey);

  renderChart("chartStatus", "doughnut", {
    labels: statusLabels,
    datasets: [{ data: Object.values(data.statusCounts), backgroundColor: statusColors.map(resolveVar) }],
  });

  const funnelOrder = ["new_lead", "in_progress", "qualified", "converted"];
  renderChart("chartFunnel", "bar", {
    labels: funnelOrder.map((s) => STATUS_META[s].label),
    datasets: [
      {
        label: "Leads",
        data: funnelOrder.map((s) => data.statusCounts[s] || 0),
        backgroundColor: CHART_COLORS.teal,
        borderRadius: 4,
      },
    ],
  }, { indexAxis: "y" });

  renderChart("chartMonthly", "bar", {
    labels: Object.keys(data.monthCounts),
    datasets: [
      {
        label: "New Leads",
        data: Object.values(data.monthCounts),
        backgroundColor: CHART_COLORS.navy,
        borderRadius: 4,
      },
    ],
  });

  renderChart("chartRevenue", "bar", {
    labels: Object.keys(data.revenueByStatus).map((s) => (STATUS_META[s] || {}).label || s),
    datasets: [
      {
        label: "Quotation ₹",
        data: Object.values(data.revenueByStatus),
        backgroundColor: CHART_COLORS.coral,
        borderRadius: 4,
      },
    ],
  });

  const tagLabels = Object.keys(data.tagCounts);
  renderChart("chartTags", "pie", {
    labels: tagLabels.length ? tagLabels : ["No tags yet"],
    datasets: [
      {
        data: tagLabels.length ? Object.values(data.tagCounts) : [1],
        backgroundColor: [CHART_COLORS.teal, CHART_COLORS.amber, CHART_COLORS.purple, CHART_COLORS.coral, CHART_COLORS.navy],
      },
    ],
  });
}

function resolveVar(colorStr) {
  if (colorStr.startsWith("var(")) {
    const varName = colorStr.slice(4, -1);
    return getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  }
  return colorStr;
}

function renderChart(canvasId, type, data, extraOptions = {}) {
  const ctx = document.getElementById(canvasId);
  if (chartInstances[canvasId]) chartInstances[canvasId].destroy();
  const isCircular = type === "doughnut" || type === "pie";
  chartInstances[canvasId] = new Chart(ctx, {
    type,
    data,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: isCircular,
          position: "bottom",
          labels: { boxWidth: 10, font: { size: 10 }, color: "#7C8B82" },
        },
      },
      scales: isCircular
        ? {}
        : {
            y: { beginAtZero: true, ticks: { precision: 0, color: "#7C8B82" }, grid: { color: "#202B25" } },
            x: { ticks: { color: "#7C8B82" }, grid: { color: "#161C19" } },
          },
      ...extraOptions,
    },
  });
}

document.getElementById("exportCsvBtn").addEventListener("click", async () => {
  const btn = document.getElementById("exportCsvBtn");
  btn.disabled = true;
  btn.textContent = "Exporting...";
  try {
    const res = await fetch("/api/leads/export", {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    if (!res.ok) throw new Error("Export fail hua");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `leads-export-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert("CSV export me error aaya: " + err.message);
  }
  btn.disabled = false;
  btn.textContent = "⬇ Export CSV";
});

document.getElementById("testFollowupBtn").addEventListener("click", async () => {
  const btn = document.getElementById("testFollowupBtn");
  btn.disabled = true;
  btn.textContent = "Checking...";
  const result = await api("/api/test-followup", { method: "POST" });
  btn.disabled = false;
  btn.textContent = "Test Follow-up Now";

  if (result.log && result.log.length === 0) {
    alert("Abhi koi lead follow-up ke liye due nahi hai.\n\nTest karne ke liye followupRules.js me 'afterHours' ko temporarily kam kar do (jaise 0.01 = ~36 second), server restart karo, aur dobara try karo.");
  } else {
    const summary = result.log
      .map((l) => `${l.phone} (stage ${l.stage}): WhatsApp=${l.results.whatsapp || "-"}, Email=${l.results.email || "-"}`)
      .join("\n");
    alert("Follow-up bheja gaya:\n\n" + summary);
  }
  loadLeads();
});

document.getElementById("saveDetailsBtn").addEventListener("click", async () => {
  if (!activePhone) return;
  const fields = {
    name: document.getElementById("fieldName").value,
    email: document.getElementById("fieldEmail").value,
    status: document.getElementById("fieldStatus").value,
    subscriptionPlan: document.getElementById("fieldPlan").value,
    quotationAmount: Number(document.getElementById("fieldQuotation").value) || null,
    tags: document
      .getElementById("fieldTags")
      .value.split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    notes: document.getElementById("fieldNotes").value,
  };
  await api(`/api/leads/${activePhone}`, { method: "PUT", body: JSON.stringify(fields) });
  const statusEl = document.getElementById("saveStatus");
  statusEl.textContent = "Saved ✓";
  setTimeout(() => (statusEl.textContent = ""), 2000);
  loadLeads();
});
