import { evaluatePolicy } from "./policy.js";
import { sendXlmPayment } from "./stellar.js";

function decodePaymentRequiredHeader(headerValue) {
  const raw = Buffer.from(String(headerValue), "base64").toString("utf8");
  return JSON.parse(raw);
}

function encodePaymentSignatureHeader(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function createBudgetGuardedFetch({
  getPolicy,
  ledger,
  secretKey,
  horizonUrl,
  explorerTxBase = "https://stellar.expert/explorer/testnet/tx",
  signer = null,
  fetchImpl = fetch,
}) {
  const payFn =
    signer ||
    (({ destination, amountXlm, memoText }) =>
      sendXlmPayment({
        secretKey,
        destination,
        amountXlm,
        memoText,
        horizonUrl,
        explorerTxBase,
      }));

  return async function guardedFetch(url, options = {}) {
    const firstResponse = await fetchImpl(url, options);

    if (firstResponse.status !== 402) {
      const data = await firstResponse.json().catch(() => null);
      return {
        ok: firstResponse.ok,
        status: firstResponse.status,
        paid: false,
        blocked: false,
        data,
      };
    }

    const headerChallenge = firstResponse.headers.get("payment-required");
    const challenge = headerChallenge
      ? decodePaymentRequiredHeader(headerChallenge)
      : await firstResponse.json();

    const requirement = challenge?.accepts?.[0];
    if (!requirement) {
      throw new Error("Received HTTP 402 without a valid x402 payment requirement.");
    }

    const amountXlm = Number(requirement.amount);
    const recipient = requirement.payTo;
    const asset = requirement.asset || "XLM";
    const network = requirement.network || "stellar:testnet";
    const invoiceId = requirement.invoiceId;
    const endpoint = new URL(url).pathname;

    // Evaluate against committed (settled + in-flight) spend and reserve synchronously before any await.
    const policy = typeof getPolicy === "function" ? getPolicy() : getPolicy;
    const committedTodayXlm = ledger.getDailyCommitted();

    const decision = evaluatePolicy({
      policy,
      spentTodayXlm: committedTodayXlm,
      amountXlm,
      recipient,
      asset,
      network,
    });

    if (!decision.allowed) {
      const event = ledger.recordBlocked({
        endpoint,
        invoiceId,
        amountXlm,
        asset,
        recipient,
        code: decision.code,
        reason: decision.reason,
      });

      return {
        ok: false,
        status: 402,
        paid: false,
        blocked: true,
        decision,
        challenge: requirement,
        event,
      };
    }

    const reservationId = ledger.reserve(amountXlm);
    let payment;
    try {
      payment = await payFn({
        destination: recipient,
        amountXlm,
        memoText: invoiceId,
      });
    } catch (err) {
      ledger.releaseReservation(reservationId);
      throw err;
    }

    const event = ledger.commitReservation(reservationId, {
      endpoint,
      invoiceId,
      amountXlm,
      asset,
      recipient,
      code: decision.code,
      reason: decision.reason,
      txHash: payment.txHash,
      ledger: payment.ledger,
      explorerUrl: payment.explorerUrl,
    });

    const retryHeaders = new Headers(options.headers || {});
    retryHeaders.set(
      "PAYMENT-SIGNATURE",
      encodePaymentSignatureHeader({
        x402Version: 2,
        invoiceId,
        txHash: payment.txHash,
      })
    );

    const paidResponse = await fetchImpl(url, {
      ...options,
      headers: retryHeaders,
    });
    const data = await paidResponse.json().catch(() => null);

    return {
      ok: paidResponse.ok,
      status: paidResponse.status,
      paid: true,
      blocked: false,
      decision,
      challenge: requirement,
      payment,
      event,
      data,
    };
  };
}
