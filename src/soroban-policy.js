import crypto from "node:crypto";
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
} from "@stellar/stellar-sdk";
import { validatePolicy } from "./policy.js";

export function getNativeXlmSacContractId() {
  return Asset.native().contractId(Networks.TESTNET);
}

export function computePolicyDigest(policy) {
  const normalized = validatePolicy(policy);
  const canonical = JSON.stringify({
    network: normalized.network,
    asset: normalized.asset,
    maxPerRequest: normalized.maxPerRequest,
    dailyLimit: normalized.dailyLimit,
    paused: normalized.paused,
    allowedRecipients: [...normalized.allowedRecipients].sort(),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

// Anchors the canonical SHA-256 policy digest and cap summary onto the agent's Stellar account
// using ManageData entries so any third party can verify off-chain policy integrity on-chain.
export async function anchorPolicyOnChain({
  secretKey,
  policy,
  horizonUrl = "https://horizon-testnet.stellar.org",
  explorerTxBase = "https://stellar.expert/explorer/testnet/tx",
}) {
  const normalized = validatePolicy(policy);
  const digestHex = computePolicyDigest(normalized);
  const capSummary = `max=${normalized.maxPerRequest};day=${normalized.dailyLimit};paused=${normalized.paused ? 1 : 0}`;

  const server = new Horizon.Server(horizonUrl);
  const keypair = Keypair.fromSecret(secretKey);
  const account = await server.loadAccount(keypair.publicKey());
  const baseFee = await server.fetchBaseFee();

  const tx = new TransactionBuilder(account, {
    fee: String(baseFee),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.manageData({
        name: "bg_policy_sha256",
        value: digestHex,
      })
    )
    .addOperation(
      Operation.manageData({
        name: "bg_policy_caps",
        value: capSummary,
      })
    )
    .setTimeout(30)
    .build();

  tx.sign(keypair);
  const result = await server.submitTransaction(tx);

  return {
    txHash: result.hash,
    ledger: result.ledger,
    digestHex,
    capSummary,
    explorerUrl: `${explorerTxBase}/${result.hash}`,
  };
}

export async function verifyPolicyAnchorOnChain({
  publicKey,
  policy,
  horizonUrl = "https://horizon-testnet.stellar.org",
}) {
  const expectedDigest = computePolicyDigest(policy);
  const server = new Horizon.Server(horizonUrl);
  const account = await server.loadAccount(publicKey);
  const rawHash = account.data_attr?.bg_policy_sha256;
  if (!rawHash) {
    return { anchored: false, matches: false, expectedDigest, onChainDigest: null };
  }
  const onChainDigest = Buffer.from(rawHash, "base64").toString("utf8");
  const rawCaps = account.data_attr?.bg_policy_caps;
  const onChainCaps = rawCaps ? Buffer.from(rawCaps, "base64").toString("utf8") : null;

  return {
    anchored: true,
    matches: onChainDigest === expectedDigest,
    expectedDigest,
    onChainDigest,
    onChainCaps,
  };
}

export async function getSorobanRpcStatus(
  sorobanRpcUrl = "https://soroban-testnet.stellar.org"
) {
  const server = new rpc.Server(sorobanRpcUrl);
  const health = await server.getHealth();
  return {
    rpcUrl: sorobanRpcUrl,
    status: health.status,
    latestLedger: health.latestLedger,
    xlmSacContractId: getNativeXlmSacContractId(),
  };
}
