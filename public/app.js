const elements = {
  networkLabel: document.getElementById("network-label"),
  themeToggle: document.getElementById("theme-toggle"),
  killSwitch: document.getElementById("kill-switch"),
  errorBanner: document.getElementById("error-banner"),
  errorText: document.getElementById("error-text"),
  retryBtn: document.getElementById("retry-btn"),
  loadingBanner: document.getElementById("loading-banner"),
  loadingText: document.getElementById("loading-text"),
  agentAddress: document.getElementById("agent-address"),
  copyAddress: document.getElementById("copy-address"),
  agentBalance: document.getElementById("agent-balance"),
  refreshBalance: document.getElementById("refresh-balance"),
  budgetNumbers: document.getElementById("budget-numbers"),
  budgetProgressBar: document.getElementById("budget-progress-bar"),
  budgetFill: document.getElementById("budget-fill"),
  guardStatusText: document.getElementById("guard-status-text"),
  resetSpend: document.getElementById("reset-spend"),
  scenarioList: document.getElementById("scenario-list"),
  policyForm: document.getElementById("policy-form"),
  maxPerRequest: document.getElementById("max-per-request"),
  dailyLimit: document.getElementById("daily-limit"),
  allowedRecipients: document.getElementById("allowed-recipients"),
  savePolicyBtn: document.getElementById("save-policy-btn"),
  policyFeedback: document.getElementById("policy-feedback"),
  eventCount: document.getElementById("event-count"),
  exportCsv: document.getElementById("export-csv"),
  emptyLedger: document.getElementById("empty-ledger"),
  ledgerTableWrap: document.getElementById("ledger-table-wrap"),
  ledgerTbody: document.getElementById("ledger-tbody"),
};

const guardToken =
  document.querySelector('meta[name="guard-token"]')?.getAttribute("content") || "";

let currentState = null;
let isBusy = false;

function setLoading(active, message = "Working...") {
  isBusy = active;
  elements.loadingBanner.hidden = !active;
  elements.loadingText.textContent = message;
  elements.killSwitch.disabled = active;
  elements.savePolicyBtn.disabled = active;
  elements.refreshBalance.disabled = active;
  elements.resetSpend.disabled = active;
  for (const btn of elements.scenarioList.querySelectorAll("button")) {
    btn.disabled = active;
  }
}

function showError(message) {
  elements.errorBanner.hidden = false;
  elements.errorText.textContent = message;
}

function clearError() {
  elements.errorBanner.hidden = true;
  elements.errorText.textContent = "";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("budget-guard-theme", theme);
  elements.themeToggle.textContent = theme === "dark" ? "Light mode" : "Dark mode";
}

async function apiJson(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.method && options.method.toUpperCase() === "POST" && guardToken) {
    headers["X-Guard-Token"] = guardToken;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

function renderScenarios(scenarios) {
  elements.scenarioList.innerHTML = "";
  for (const scenario of scenarios) {
    const row = document.createElement("div");
    row.className = "scenario-item";

    const info = document.createElement("div");
    info.className = "scenario-info";

    const title = document.createElement("div");
    title.className = "scenario-title";
    title.textContent = scenario.label;

    const meta = document.createElement("div");
    meta.className = "scenario-meta";
    meta.textContent = `${scenario.amountXlm} XLM | ${scenario.recipientType} | ${scenario.expectedOutcome}`;

    info.appendChild(title);
    info.appendChild(meta);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary btn-small";
    btn.textContent = "Run request";
    btn.disabled = isBusy;
    btn.addEventListener("click", () => runScenario(scenario));

    row.appendChild(info);
    row.appendChild(btn);
    elements.scenarioList.appendChild(row);
  }
}

function renderLedger(events) {
  elements.eventCount.textContent = `${events.length} ${events.length === 1 ? "event" : "events"}`;
  elements.exportCsv.disabled = events.length === 0;

  if (!events.length) {
    elements.emptyLedger.hidden = false;
    elements.ledgerTableWrap.hidden = true;
    return;
  }

  elements.emptyLedger.hidden = true;
  elements.ledgerTableWrap.hidden = false;
  elements.ledgerTbody.innerHTML = "";

  for (const evt of events) {
    const tr = document.createElement("tr");

    const statusTd = document.createElement("td");
    const tag = document.createElement("span");
    tag.className = `status-tag ${evt.status === "SETTLED" ? "status-settled" : "status-blocked"}`;
    tag.textContent = evt.status;
    statusTd.appendChild(tag);

    const endpointTd = document.createElement("td");
    const routeCode = document.createElement("code");
    routeCode.className = "mono-value";
    routeCode.textContent = evt.endpoint || "";
    endpointTd.appendChild(routeCode);

    const amountTd = document.createElement("td");
    amountTd.className = "mono-value";
    amountTd.textContent = `${evt.amountXlm} ${evt.asset || "XLM"}`;

    const proofTd = document.createElement("td");
    const codeLine = document.createElement("div");
    codeLine.className = "mono-value";
    codeLine.textContent = evt.code || "";
    proofTd.appendChild(codeLine);

    const reasonLine = document.createElement("div");
    reasonLine.className = "decision-reason";
    reasonLine.textContent = evt.reason || "";
    proofTd.appendChild(reasonLine);

    if (evt.txHash && evt.explorerUrl) {
      const link = document.createElement("a");
      link.className = "proof-link";
      link.href = evt.explorerUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = `Stellar Expert: ${evt.txHash.slice(0, 14)}...`;
      proofTd.appendChild(link);
    }

    tr.appendChild(statusTd);
    tr.appendChild(endpointTd);
    tr.appendChild(amountTd);
    tr.appendChild(proofTd);
    elements.ledgerTbody.appendChild(tr);
  }
}

function renderState(state) {
  currentState = state;
  elements.networkLabel.textContent = state.network;
  elements.agentAddress.textContent = state.wallet.agentPublicKey;
  elements.agentBalance.textContent = `${Number(state.wallet.balanceXlm).toFixed(4)} XLM`;

  const spent = Number(state.spentTodayXlm || 0);
  const limit = Number(state.policy.dailyLimit || 0);
  const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;

  elements.budgetNumbers.textContent = `${spent} / ${limit} XLM`;
  elements.budgetProgressBar.setAttribute("aria-valuenow", String(pct));
  elements.budgetFill.style.width = `${pct}%`;
  elements.budgetFill.classList.toggle("near-limit", pct >= 85);

  const paused = Boolean(state.policy.paused);
  elements.killSwitch.setAttribute("aria-pressed", String(paused));
  elements.killSwitch.textContent = paused ? "Resume spending" : "Pause spending";
  elements.guardStatusText.textContent = paused
    ? "Spending paused by kill switch"
    : "Firewall active (pre-sign checks enabled)";

  elements.maxPerRequest.value = String(state.policy.maxPerRequest);
  elements.dailyLimit.value = String(state.policy.dailyLimit);
  elements.allowedRecipients.value = (state.policy.allowedRecipients || []).join("\n");

  renderScenarios(state.scenarios || []);
  renderLedger(state.events || []);
}

async function fetchState() {
  clearError();
  setLoading(true, "Loading Stellar Testnet wallet and policy state...");
  try {
    const state = await apiJson("/api/state");
    renderState(state);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

async function runScenario(scenario) {
  clearError();
  setLoading(true, `Running ${scenario.label} against x402 endpoint...`);
  try {
    const response = await apiJson("/api/scenarios/run", {
      method: "POST",
      body: JSON.stringify({ route: scenario.route }),
    });
    renderState(response.state);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

elements.themeToggle.addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(current === "dark" ? "light" : "dark");
});

elements.killSwitch.addEventListener("click", async () => {
  if (!currentState) return;
  clearError();
  const nextPaused = !currentState.policy.paused;
  setLoading(true, nextPaused ? "Pausing agent spending..." : "Resuming agent spending...");
  try {
    const response = await apiJson("/api/policy", {
      method: "POST",
      body: JSON.stringify({ paused: nextPaused }),
    });
    renderState(response.state);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
});

elements.policyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  elements.policyFeedback.textContent = "";

  const maxPerRequest = Number(elements.maxPerRequest.value);
  const dailyLimit = Number(elements.dailyLimit.value);
  const allowedRecipients = elements.allowedRecipients.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!Number.isFinite(maxPerRequest) || maxPerRequest <= 0) {
    showError("Max per request must be a positive number.");
    return;
  }
  if (!Number.isFinite(dailyLimit) || dailyLimit <= 0) {
    showError("Daily limit must be a positive number.");
    return;
  }

  setLoading(true, "Updating policy rules...");
  try {
    const response = await apiJson("/api/policy", {
      method: "POST",
      body: JSON.stringify({
        maxPerRequest,
        dailyLimit,
        allowedRecipients,
        persistToDisk: true,
      }),
    });
    renderState(response.state);
    elements.policyFeedback.textContent = "Policy rules saved to policy.json.";
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
});

elements.refreshBalance.addEventListener("click", fetchState);
elements.retryBtn.addEventListener("click", fetchState);

elements.copyAddress.addEventListener("click", async () => {
  const addr = currentState?.wallet?.agentPublicKey;
  if (!addr) return;
  try {
    await navigator.clipboard.writeText(addr);
    elements.copyAddress.textContent = "Copied";
    setTimeout(() => {
      elements.copyAddress.textContent = "Copy address";
    }, 1500);
  } catch {
    showError("Clipboard copy failed. Select and copy the address manually.");
  }
});

elements.exportCsv.addEventListener("click", () => {
  const events = currentState?.events || [];
  if (!events.length) return;
  const csvEscape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const headers = ["timestamp", "status", "endpoint", "amountXlm", "asset", "recipient", "code", "reason", "txHash", "explorerUrl"];
  const rows = [
    headers.join(","),
    ...events.map((e) =>
      headers.map((key) => csvEscape(e[key])).join(",")
    ),
  ];
  const blob = new Blob([`${rows.join("\n")}\n`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `stellar-budget-guard-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

elements.resetSpend.addEventListener("click", async () => {
  clearError();
  setLoading(true, "Resetting today's local spend counter...");
  try {
    const response = await apiJson("/api/ledger/reset", { method: "POST" });
    renderState(response.state);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
});

applyTheme(localStorage.getItem("budget-guard-theme") || "light");
fetchState();
