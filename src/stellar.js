import {
  Asset,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { formatXlm, xlmToStroops } from "./policy.js";

export function createHorizonServer(horizonUrl) {
  return new Horizon.Server(horizonUrl);
}

export async function fundWithFriendbot(publicKey, friendbotUrl) {
  const url = `${friendbotUrl}?addr=${encodeURIComponent(publicKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Friendbot funding failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function accountExists(publicKey, horizonUrl) {
  const server = createHorizonServer(horizonUrl);
  try {
    await server.loadAccount(publicKey);
    return true;
  } catch (err) {
    if (err?.response?.status === 404) return false;
    throw err;
  }
}

export async function ensureTestnetAccount({ secretKey, horizonUrl, friendbotUrl }) {
  const keypair = secretKey ? Keypair.fromSecret(secretKey) : Keypair.random();
  const publicKey = keypair.publicKey();
  let fundedByFriendbot = false;

  const exists = await accountExists(publicKey, horizonUrl);
  if (!exists) {
    await fundWithFriendbot(publicKey, friendbotUrl);
    fundedByFriendbot = true;
  }

  return {
    keypair,
    publicKey,
    secretKey: keypair.secret(),
    fundedByFriendbot,
  };
}

export async function ensureTestnetPublicAccount({ publicKey, horizonUrl, friendbotUrl }) {
  if (publicKey) {
    const exists = await accountExists(publicKey, horizonUrl);
    if (!exists) {
      await fundWithFriendbot(publicKey, friendbotUrl);
      return { publicKey, fundedByFriendbot: true };
    }
    return { publicKey, fundedByFriendbot: false };
  }

  const generated = Keypair.random();
  await fundWithFriendbot(generated.publicKey(), friendbotUrl);
  return { publicKey: generated.publicKey(), fundedByFriendbot: true };
}

export async function getNativeBalance(publicKey, horizonUrl) {
  const server = createHorizonServer(horizonUrl);
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? native.balance : "0.0000000";
}

export async function sendXlmPayment({
  secretKey,
  destination,
  amountXlm,
  memoText,
  horizonUrl,
  explorerTxBase = "https://stellar.expert/explorer/testnet/tx",
}) {
  const server = createHorizonServer(horizonUrl);
  const sourceKeypair = Keypair.fromSecret(secretKey);
  const sourceAccount = await server.loadAccount(sourceKeypair.publicKey());
  const baseFee = await server.fetchBaseFee();

  // Stellar Memo.text is capped at 28 UTF-8 bytes.
  const safeMemo = memoText ? String(memoText).slice(0, 28) : "";

  const builder = new TransactionBuilder(sourceAccount, {
    fee: String(baseFee),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination,
        asset: Asset.native(),
        amount: formatXlm(amountXlm),
      })
    )
    .setTimeout(30);

  if (safeMemo) {
    builder.addMemo(Memo.text(safeMemo));
  }

  const transaction = builder.build();
  transaction.sign(sourceKeypair);

  const result = await server.submitTransaction(transaction);
  return {
    txHash: result.hash,
    ledger: result.ledger,
    explorerUrl: `${explorerTxBase}/${result.hash}`,
  };
}

export async function verifyXlmPaymentOnTestnet({
  txHash,
  expectedDestination,
  expectedAmountXlm,
  expectedMemo,
  horizonUrl,
}) {
  const server = createHorizonServer(horizonUrl);
  const tx = await server.transactions().transaction(txHash).call();

  if (!tx.successful) {
    return { valid: false, reason: "Transaction did not succeed on Stellar Testnet." };
  }

  if (expectedMemo && tx.memo !== expectedMemo) {
    return {
      valid: false,
      reason: `Transaction memo mismatch (expected ${expectedMemo}, got ${tx.memo || "none"}).`,
    };
  }

  const opsPage = await server.operations().forTransaction(txHash).call();
  const requiredStroops = xlmToStroops(expectedAmountXlm);

  const matchingOp = opsPage.records.find(
    (op) =>
      op.type === "payment" &&
      op.asset_type === "native" &&
      op.to === expectedDestination &&
      xlmToStroops(op.amount) >= requiredStroops
  );

  if (!matchingOp) {
    return {
      valid: false,
      reason: "No matching native XLM payment operation found for expected recipient and amount.",
    };
  }

  return {
    valid: true,
    txHash: tx.hash,
    ledger: tx.ledger_attr,
    from: matchingOp.from,
    to: matchingOp.to,
    amountXlm: Number(matchingOp.amount),
  };
}
