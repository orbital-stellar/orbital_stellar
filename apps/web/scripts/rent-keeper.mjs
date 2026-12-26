#!/usr/bin/env node
/**
 * Renews every rent tank that pays for its own renewal, and earns the
 * difference. Nothing here is privileged: anyone can run one, and tanks are
 * kept alive as long as somebody does.
 *
 *   RENT_KEEPER_SECRET=S... node apps/web/scripts/rent-keeper.mjs          # once
 *   RENT_KEEPER_SECRET=S... node apps/web/scripts/rent-keeper.mjs --watch  # every 10 minutes
 *   ... --dry-run                                                          # only say what it would do
 *
 * The account only ever spends its own XLM on network fees.
 */
import {
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.RENT_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = process.env.RENT_NETWORK_PASSPHRASE ?? Networks.TESTNET;
const TANKS =
  process.env.RENT_TANK_CONTRACT_ID ?? "CBYFNALAVVODT3HLTOTVQXW5SBSZ3GYPP5N747WXAF33XHGUO6LRNC3X";
const WATCH_INTERVAL_MS = 10 * 60_000;
const DRY_RUN = process.argv.includes("--dry-run");

if (!process.env.RENT_KEEPER_SECRET) {
  console.error("Set RENT_KEEPER_SECRET to the secret of a funded account used only for this.");
  process.exit(1);
}
const keeper = Keypair.fromSecret(process.env.RENT_KEEPER_SECRET);
const server = new rpc.Server(RPC_URL);
const contract = new Contract(TANKS);
const xlm = (stroops) => (Number(stroops) / 1e7).toFixed(2);

async function build(method, ...args) {
  const account = await server.getAccount(keeper.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
}

async function simulateRenewal(id, minReward) {
  const tx = await build(
    "renew",
    nativeToScVal(id, { type: "u64" }),
    nativeToScVal(keeper.publicKey(), { type: "address" }),
    nativeToScVal(minReward, { type: "i128" }),
  );
  const result = await server.simulateTransaction(tx);
  // Not due, paused or unpaid: normal, and nothing to do about it here.
  if (rpc.Api.isSimulationError(result)) return null;
  const ready = rpc.assembleTransaction(tx, result).build();
  return { ready, reward: scValToNative(result.result.retval), fee: BigInt(ready.fee) };
}

async function renew(id) {
  const offer = await simulateRenewal(id, 0n);
  if (!offer) return;
  if (offer.reward <= offer.fee) {
    console.log(`tank ${id}: pays ${xlm(offer.reward)}, costs up to ${xlm(offer.fee)}; waiting`);
    return;
  }
  if (DRY_RUN) {
    console.log(`tank ${id}: would earn at least ${xlm(offer.reward - offer.fee)}`);
    return;
  }
  // Refuse less than the fee, in case the tank is drained before this lands.
  const checked = await simulateRenewal(id, offer.fee);
  if (!checked) return;
  checked.ready.sign(keeper);
  const sent = await server.sendTransaction(checked.ready);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  // Thrown so that the scheduled run shows as failed and somebody looks.
  if (done.status !== "SUCCESS") throw new Error(`renewal ${done.status}, ${sent.hash}`);
  console.log(`tank ${id}: renewed for ${xlm(checked.reward)}, ${sent.hash}`);
}

async function sweep() {
  const count = await server.simulateTransaction(await build("count"));
  if (rpc.Api.isSimulationError(count)) throw new Error(count.error);
  const total = Number(scValToNative(count.result.retval));
  for (let id = 0; id < total; id++) {
    // One bad tank must not stop the others from being renewed.
    await renew(id).catch((error) => {
      console.error(`tank ${id}: ${error.message}`);
      // A scheduled run that could not check a tank should not look healthy.
      process.exitCode = 1;
    });
  }
}

if (process.argv.includes("--watch")) {
  for (;;) {
    await sweep().catch((error) => console.error(error.message));
    await new Promise((resolve) => setTimeout(resolve, WATCH_INTERVAL_MS));
  }
} else {
  await sweep();
}
