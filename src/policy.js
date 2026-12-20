import crypto from "node:crypto";
import fs from "node:fs";
import { StrKey } from "@stellar/stellar-sdk";

const STROOPS_PER_XLM = 10_000_000;

// Convert XLM amounts to integer stroops so policy limits avoid float rounding drift.
export function xlmToStroops(amount) {
  const num = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid XLM amount: ${amount}`);
  }
  return Math.round(num * STROOPS_PER_XLM);
}

export function stroopsToXlm(stroops) {
  return Number((stroops / STROOPS_PER_XLM).toFixed(7));
}

export function formatXlm(amount) {
  const num = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(num)) return "0.0000000";
  return num.toFixed(7);
}

export function getUtcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function validatePolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new Error("Policy must be a JSON object.");
  }
  const maxPerRequest = Number(policy.maxPerRequest);
  const dailyLimit = Number(policy.dailyLimit);
  if (!Number.isFinite(maxPerRequest) || maxPerRequest <= 0) {
    throw new Error("policy.maxPerRequest must be a positive number.");
  }
  if (!Number.isFinite(dailyLimit) || dailyLimit <= 0) {
    throw new Error("policy.dailyLimit must be a positive number.");
  }
  if (xlmToStroops(maxPerRequest) > xlmToStroops(dailyLimit)) {
    throw new Error("policy.maxPerRequest cannot exceed policy.dailyLimit.");
  }
  if (!Array.isArray(policy.allowedRecipients)) {
    throw new Error("policy.allowedRecipients must be an array of Stellar public keys.");
  }

  const allowedRecipients = policy.allowedRecipients
    .map((addr) => String(addr).trim())
    .filter(Boolean);

  for (const addr of allowedRecipients) {
    if (!StrKey.isValidEd25519PublicKey(addr)) {
      throw new Error(`Invalid Stellar public key in allowedRecipients: ${addr}`);
    }
  }

  return {
    network: policy.network || "stellar:testnet",
    asset: policy.asset || "XLM",
    maxPerRequest,
    dailyLimit,
    paused: Boolean(policy.paused),
    allowedRecipients,
  };
}

export function loadPolicy(policyPath) {
  const raw = fs.readFileSync(policyPath, "utf8");
  return validatePolicy(JSON.parse(raw));
}

export function savePolicy(policyPath, policy) {
  const normalized = validatePolicy(policy);
  const tmpPath = `${policyPath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, policyPath);
  return normalized;
}

export function evaluatePolicy({
  policy,
  spentTodayXlm = 0,
  amountXlm,
  recipient,
  asset = "XLM",
  network = "stellar:testnet",
}) {
  const normalized = validatePolicy(policy);

  if (normalized.paused) {
    return {
      allowed: false,
      code: "POLICY_PAUSED",
      reason: "Spending is paused by operator kill switch.",
    };
  }

  if (network !== normalized.network) {
    return {
      allowed: false,
      code: "NETWORK_MISMATCH",
      reason: `Payment network ${network} does not match policy network ${normalized.network}.`,
    };
  }

  if (asset !== normalized.asset) {
    return {
      allowed: false,
      code: "ASSET_MISMATCH",
      reason: `Payment asset ${asset} does not match policy asset ${normalized.asset}.`,
    };
  }

  const parsedAmount = Number(amountXlm);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return {
      allowed: false,
      code: "INVALID_AMOUNT",
      reason: `Payment amount must be greater than zero (received ${amountXlm}).`,
    };
  }

  if (!StrKey.isValidEd25519PublicKey(String(recipient || ""))) {
    return {
      allowed: false,
      code: "INVALID_RECIPIENT",
      reason: `Recipient ${recipient} is not a valid Stellar Ed25519 public key.`,
    };
  }

  if (!normalized.allowedRecipients.includes(recipient)) {
    return {
      allowed: false,
      code: "RECIPIENT_NOT_ALLOWED",
      reason: `Recipient ${recipient} is not in allowedRecipients.`,
    };
  }

  const amountStroops = xlmToStroops(parsedAmount);
  const maxPerRequestStroops = xlmToStroops(normalized.maxPerRequest);
  if (amountStroops > maxPerRequestStroops) {
    return {
      allowed: false,
      code: "MAX_PER_REQUEST_EXCEEDED",
      reason: `Requested ${parsedAmount} ${normalized.asset} exceeds maxPerRequest (${normalized.maxPerRequest} ${normalized.asset}).`,
    };
  }

  const spentStroops = xlmToStroops(spentTodayXlm);
  const dailyLimitStroops = xlmToStroops(normalized.dailyLimit);
  if (spentStroops + amountStroops > dailyLimitStroops) {
    const remaining = stroopsToXlm(Math.max(0, dailyLimitStroops - spentStroops));
    return {
      allowed: false,
      code: "DAILY_LIMIT_EXCEEDED",
      reason: `Requested ${parsedAmount} ${normalized.asset} exceeds remaining daily budget (${remaining} of ${normalized.dailyLimit} ${normalized.asset}).`,
    };
  }

  return {
    allowed: true,
    code: "ALLOWED",
    reason: "Request satisfies all pre-sign spending rules.",
  };
}

export class SpendLedger {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.pendingReservations = new Map();
    this.state = {
      dailyStroops: {},
      events: [],
    };
    if (this.filePath && fs.existsSync(this.filePath)) {
      // Fail closed on corrupted ledger files so daily limits are never silently reset.
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || typeof parsed.dailyStroops !== "object") {
        throw new Error(`Corrupted spend ledger at ${this.filePath}. Fix or remove it before starting.`);
      }
      this.state = {
        dailyStroops: parsed.dailyStroops,
        events: Array.isArray(parsed.events) ? parsed.events : [],
      };
    }
  }

  persist() {
    if (!this.filePath) return;
    const tmpPath = `${this.filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    fs.renameSync(tmpPath, this.filePath);
  }

  getDailySpent(dateKey = getUtcDateKey()) {
    const stroops = this.state.dailyStroops[dateKey] || 0;
    return stroopsToXlm(stroops);
  }

  getDailyCommitted(dateKey = getUtcDateKey()) {
    let total = this.state.dailyStroops[dateKey] || 0;
    for (const res of this.pendingReservations.values()) {
      if (res.dateKey === dateKey) {
        total += res.amountStroops;
      }
    }
    return stroopsToXlm(total);
  }

  reserve(amountXlm, dateKey = getUtcDateKey()) {
    const id = `res_${crypto.randomBytes(8).toString("hex")}`;
    const amountStroops = xlmToStroops(amountXlm);
    this.pendingReservations.set(id, { dateKey, amountStroops });
    return id;
  }

  releaseReservation(reservationId) {
    this.pendingReservations.delete(reservationId);
  }

  commitReservation(reservationId, entry) {
    const reservation = this.pendingReservations.get(reservationId);
    if (!reservation) {
      return this.recordSettlement(entry);
    }
    this.pendingReservations.delete(reservationId);
    return this.recordSettlement(entry, reservation.dateKey);
  }

  recordSettlement(entry, dateKey = getUtcDateKey()) {
    const amountStroops = xlmToStroops(entry.amountXlm);
    this.state.dailyStroops[dateKey] = (this.state.dailyStroops[dateKey] || 0) + amountStroops;
    const record = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      status: "SETTLED",
      ...entry,
    };
    this.state.events.unshift(record);
    this.state.events = this.state.events.slice(0, 100);
    this.persist();
    return record;
  }

  recordBlocked(entry) {
    const record = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      status: "BLOCKED",
      ...entry,
    };
    this.state.events.unshift(record);
    this.state.events = this.state.events.slice(0, 100);
    this.persist();
    return record;
  }

  resetToday(dateKey = getUtcDateKey()) {
    this.state.dailyStroops[dateKey] = 0;
    this.persist();
  }

  getEvents() {
    return [...this.state.events];
  }
}
