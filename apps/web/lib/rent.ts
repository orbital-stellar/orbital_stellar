import "server-only";

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  ContractMonitor,
  isContractAddress,
  type ContractHealth,
} from "@orbital-stellar/pulse-core";
import { SOROBAN_RPC_URLS } from "@/lib/engine";
import { extensionTarget, type EntryPrice } from "@/lib/rentPlan";
import {
  EARLIER_EXTENDERS,
  LEDGERS_PER_DAY,
  MAX_LEDGERS,
  NETWORK_PASSPHRASES,
  RENT_CONTRACTS,
  RENT_EXTENDERS,
  TANK_NETWORK,
  type ExtendAction,
  type Receipt,
  type ReceiptLine,
  type RentAction,
  type RentNetwork,
} from "@/lib/rentShared";

/** A problem worth showing to the person who caused it. */
export class RentError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type Tank = {
  id: number;
  owner: string;
  target: string;
  period: number;
  maxReward: bigint;
  /** Hash of the code the money may be spent on. */
  code: string;
  dueAt: number;
  balance: bigint;
  usage: bigint;
  toll: bigint;
  autopay: bigint;
  totalShares: bigint;
  renewals: number;
};

export type TankView = Tank & {
  paused: boolean;
  /** What renewing right now would pay. */
  reward: bigint;
  ownerSavings: bigint;
};

const servers = new Map<RentNetwork, rpc.Server>();

function server(network: RentNetwork): rpc.Server {
  let s = servers.get(network);
  if (!s) servers.set(network, (s = new rpc.Server(SOROBAN_RPC_URLS[network])));
  return s;
}

function tanksContract(): string {
  const contracts = RENT_CONTRACTS[TANK_NETWORK];
  if (!contracts) throw new RentError("Rent tanks are not available on this network yet.", 503);
  return contracts.tanks;
}

/** `Error` in `contracts/rent/tank/src/lib.rs`, by number. */
const CONTRACT_ERRORS: Record<number, string> = {
  1: "There is no rent tank with that number.",
  2: "The renewal period must be between 1 and 180 days.",
  3: "That amount is not allowed.",
  4: "Built-in asset contracts never expire, so this one does not need a tank.",
  5: "This contract is not due for renewal yet.",
  6: "The contract's code changed, so this tank is paused until the new code is approved.",
  7: "Renewing pays less than you asked for.",
  8: "The code has not changed, so there is nothing to approve.",
  9: "The contract is running different code from what you reviewed.",
  10: "Only people with money in this tank can do that.",
  11: "You already approved this code.",
  12: "The toll went up. Reload to see the new price.",
  13: "Terms cannot change while other people have money in the tank.",
  14: "That is more than your savings hold.",
};

/** Calls that move the caller's XLM in, and never fail with `NotAFunder`. */
const PAYING_METHODS = new Set(["fund", "pay", "save"]);
/** The XLM contract's `BalanceError`, which shares its number with `NotAFunder`. */
const BALANCE_ERROR = 10;

export function readableError(error: string, method: string): string {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(error)?.[1]);
  if (code === BALANCE_ERROR && PAYING_METHODS.has(method)) {
    return "This account does not have enough XLM.";
  }
  return CONTRACT_ERRORS[code] ?? "The network rejected this. Check the amount and your balance.";
}

/** Throwaway source for reads: simulation never checks that it exists. */
function reader(): Account {
  return new Account(Keypair.random().publicKey(), "0");
}

async function read(
  network: RentNetwork,
  contract: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<unknown> {
  const tx = new TransactionBuilder(reader(), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASES[network],
  })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const result = await server(network).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(result)) throw new RentError(readableError(result.error, method));
  return result.result ? scValToNative(result.result.retval) : undefined;
}

async function view(method: string, ...args: xdr.ScVal[]): Promise<unknown> {
  return read(TANK_NETWORK, tanksContract(), method, ...args);
}

/** Extensions made through Orbital, or `null` where its contract is not deployed. */
export async function countExtensions(network: RentNetwork): Promise<number | null> {
  const extender = RENT_EXTENDERS[network];
  return extender ? Number(await read(network, extender, "count")) : null;
}

const u64 = (value: number): xdr.ScVal => nativeToScVal(value, { type: "u64" });
const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: "u32" });
const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: "i128" });
const address = (value: string): xdr.ScVal => Address.fromString(value).toScVal();

function toTank(id: number, raw: Record<string, unknown>): Tank {
  return {
    id,
    owner: raw.owner as string,
    target: raw.target as string,
    period: raw.period as number,
    maxReward: raw.max_reward as bigint,
    code: Buffer.from(raw.code as Uint8Array).toString("hex"),
    dueAt: raw.due_at as number,
    balance: raw.balance as bigint,
    usage: raw.usage as bigint,
    toll: raw.toll as bigint,
    autopay: raw.autopay as bigint,
    totalShares: raw.total_shares as bigint,
    renewals: raw.renewals as number,
  };
}

export async function getTank(id: number): Promise<TankView> {
  const raw = (await view("tank", u64(id))) as Record<string, unknown>;
  const tank = toTank(id, raw);
  const [status, savings] = await Promise.all([
    view("status", u64(id)) as Promise<{ paused: boolean; reward: bigint }>,
    view("savings", address(tank.owner)) as Promise<bigint>,
  ]);
  return { ...tank, paused: status.paused, reward: status.reward, ownerSavings: savings };
}

const MAX_KEYS = 200;
/** Newest tanks searched. An index replaces this once there are more. */
const MAX_TANKS_SEARCHED = 1_000;

/** Every tank, newest first, read straight from storage in a few requests. */
export async function listTanks(): Promise<Tank[]> {
  const count = Number(await view("count"));
  const ids: number[] = [];
  for (let id = count - 1; id >= Math.max(0, count - MAX_TANKS_SEARCHED); id--) ids.push(id);
  const contract = address(tanksContract());
  const pages: number[][] = [];
  for (let i = 0; i < ids.length; i += MAX_KEYS) pages.push(ids.slice(i, i + MAX_KEYS));
  const found = await Promise.all(
    pages.map((page) =>
      server(TANK_NETWORK).getLedgerEntries(
        ...page.map((id) =>
          xdr.LedgerKey.contractData(
            new xdr.LedgerKeyContractData({
              contract: Address.fromScVal(contract).toScAddress(),
              key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Tank"), u64(id)]),
              durability: xdr.ContractDataDurability.persistent(),
            }),
          ),
        ),
      ),
    ),
  );
  return found
    .flatMap((r) => r.entries)
    .map((entry) => {
      const data = entry.val.contractData();
      const id = Number((scValToNative(data.key()) as [string, bigint])[1]);
      return toTank(id, scValToNative(data.val()) as Record<string, unknown>);
    })
    .sort((a, b) => b.id - a.id);
}

/** A single reading, or `null` if there is no such contract. */
export async function getHealth(
  network: RentNetwork,
  contractId: string,
): Promise<ContractHealth | null> {
  if (!isContractAddress(contractId)) {
    throw new RentError("That is not a contract ID. They start with C and are 56 characters long.");
  }
  const monitor = new ContractMonitor({ rpcUrl: SOROBAN_RPC_URLS[network] });
  monitor.watch(contractId);
  try {
    await monitor.poll();
  } catch {
    throw new RentError(`Could not read ${network} right now. Try again shortly.`, 502);
  }
  const health = monitor.health(contractId) ?? null;
  monitor.stop();
  return health;
}

type Entry = { key: xdr.LedgerKey; left: number };

/** Every ledger entry the contract stops working without. */
function entriesOf(health: ContractHealth): Entry[] {
  const entries = [
    { key: new Contract(health.contractId).getFootprint(), left: health.instance.ledgersRemaining },
  ];
  if (health.code && health.wasmHash) {
    const hash = Buffer.from(health.wasmHash, "hex");
    entries.push({
      key: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash })),
      left: health.code.ledgersRemaining,
    });
  }
  if (health.reference && health.externalRef) {
    entries.push({
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: Address.fromString(health.externalRef.owner).toScAddress(),
          key: xdr.ScVal.scvExecutableTag(health.externalRef.tag),
          durability: xdr.ContractDataDurability.persistent(),
        }),
      ),
      left: health.reference.ledgersRemaining,
    });
  }
  return entries;
}

/** Most to bid for a place in a ledger. The network charges less when it can. */
const MAX_INCLUSION_FEE = "10000";

function extension(
  network: RentNetwork,
  source: Account,
  keys: xdr.LedgerKey[],
  extendTo: number,
): Transaction {
  return new TransactionBuilder(source, {
    fee: MAX_INCLUSION_FEE,
    networkPassphrase: NETWORK_PASSPHRASES[network],
  })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(300)
    .build();
}

/** The same extension through Orbital's contract, which publishes that it did it. */
function recordedExtension(
  network: RentNetwork,
  extender: string,
  source: Account,
  target: string,
  extendTo: number,
): Transaction {
  return new TransactionBuilder(source, {
    fee: MAX_INCLUSION_FEE,
    networkPassphrase: NETWORK_PASSPHRASES[network],
  })
    .addOperation(
      new Contract(extender).call(
        "extend",
        address(source.accountId()),
        address(target),
        u32(extendTo),
      ),
    )
    .setTimeout(300)
    .build();
}

const PRICED_LEDGERS = 30 * LEDGERS_PER_DAY;

/**
 * What each of a contract's entries costs at today's network prices, or `null`
 * when that cannot be read or the contract has already expired. Simulated
 * prices include a margin, so the network usually charges less.
 */
export async function entryPrices(
  network: RentNetwork,
  health: ContractHealth,
): Promise<EntryPrice[] | null> {
  if (health.status === "expired") return null;
  const prices = await Promise.all(
    entriesOf(health).map(async ({ key, left }): Promise<EntryPrice | null> => {
      const extendTo = extensionTarget([left], 30);
      if (extendTo === null) return { left, monthly: null };
      const result = await server(network).simulateTransaction(
        extension(network, reader(), [key], extendTo),
      );
      if (rpc.Api.isSimulationError(result)) return null;
      // Rent grows in step with time, so scale up if the network's limit cut it short.
      const monthly =
        (BigInt(result.minResourceFee) * BigInt(PRICED_LEDGERS)) / BigInt(extendTo - left);
      return { left, monthly };
    }),
  );
  return prices.some((p) => p === null) ? null : (prices as EntryPrice[]);
}

function parseTankId(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RentError("There is no rent tank with that number.");
  }
  return value;
}

function parseStroops(value: unknown, allowZero = false): bigint {
  if (typeof value !== "string" || !/^\d{1,19}$/.test(value)) {
    throw new RentError("Enter an amount in XLM.");
  }
  const amount = BigInt(value);
  if (amount === 0n && !allowZero) throw new RentError("Enter an amount above zero.");
  return amount;
}

function parsePeriod(days: unknown): number {
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 180) {
    throw new RentError("The renewal period must be between 1 and 180 days.");
  }
  return Math.min(days * LEDGERS_PER_DAY, MAX_LEDGERS);
}

/** The ledger a contract stops working at, so a new tank starts paying just before. */
async function expiryOf(contractId: string): Promise<number> {
  const health = await getHealth(TANK_NETWORK, contractId);
  if (!health) throw new RentError(`There is no contract with this ID on ${TANK_NETWORK}.`, 404);
  const entries = [health.instance, health.code, health.reference].filter((e) => e !== undefined);
  return Math.max(0, Math.min(...entries.map((e) => e.liveUntilLedger)));
}

/** The contract call for an action taken by `source`. */
export async function toCall(
  source: string,
  a: Exclude<RentAction, ExtendAction>,
): Promise<{ method: string; args: xdr.ScVal[] }> {
  const from = address(source);
  switch (a.action) {
    case "open": {
      if (!isContractAddress(a.target)) throw new RentError("That is not a contract ID.");
      const terms = [u32(parsePeriod(a.periodDays)), i128(parseStroops(a.maxReward))];
      const liveUntil = u32(await expiryOf(a.target));
      return { method: "open", args: [from, address(a.target), ...terms, liveUntil] };
    }
    case "set_terms":
      return {
        method: "set_terms",
        args: [
          u64(parseTankId(a.tank)),
          u32(parsePeriod(a.periodDays)),
          i128(parseStroops(a.maxReward)),
        ],
      };
    case "set_toll":
      return {
        method: "set_toll",
        args: [u64(parseTankId(a.tank)), i128(parseStroops(a.toll, true))],
      };
    case "set_autopay":
      return {
        method: "set_autopay",
        args: [u64(parseTankId(a.tank)), i128(parseStroops(a.limit, true))],
      };
    case "save":
    case "withdraw":
      return { method: a.action, args: [from, i128(parseStroops(a.amount))] };
    case "fund":
    case "pay":
      return {
        method: a.action,
        args: [from, u64(parseTankId(a.tank)), i128(parseStroops(a.amount))],
      };
    case "refund":
      return { method: "refund", args: [from, u64(parseTankId(a.tank))] };
    case "renew":
      return { method: "renew", args: [u64(parseTankId(a.tank)), from, i128(0n)] };
    case "approve": {
      if (typeof a.code !== "string" || !/^[0-9a-f]{64}$/.test(a.code)) {
        throw new RentError("That is not a code hash.");
      }
      const code = xdr.ScVal.scvBytes(Buffer.from(a.code, "hex"));
      return { method: "approve", args: [from, u64(parseTankId(a.tank)), code] };
    }
    default:
      throw new RentError("Unknown action.");
  }
}

async function payer(network: RentNetwork, source: string): Promise<Account> {
  try {
    return await server(network).getAccount(source);
  } catch {
    throw new RentError(`This account has no XLM on ${network} yet.`);
  }
}

export function parseNetwork(value: unknown): RentNetwork {
  if (value !== "testnet" && value !== "mainnet") throw new RentError("Choose a network.");
  return value;
}

/**
 * Extends every entry a contract needs, whenever the payer likes. The payment
 * is the transaction's own fee, so no contract of ours ever holds it.
 */
async function prepareExtension(source: string, action: ExtendAction): Promise<string> {
  const network = parseNetwork(action.network);
  const { days } = action;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 180) {
    throw new RentError("Choose between 1 and 180 days.");
  }
  const health = await getHealth(network, action.contract);
  if (!health) throw new RentError(`There is no contract with this ID on ${network}.`, 404);
  if (health.status === "expired") {
    throw new RentError(
      "This contract has expired. It has to be restored before it can be extended.",
    );
  }
  const entries = entriesOf(health);
  const extendTo = extensionTarget(
    entries.map((e) => e.left),
    days,
  );
  if (extendTo === null) {
    throw new RentError("This contract is already paid up as far ahead as the network allows.");
  }
  const account = await payer(network, source);
  const extender = RENT_EXTENDERS[network];
  const tx = extender
    ? recordedExtension(network, extender, account, health.contractId, extendTo)
    : extension(
        network,
        account,
        entries.map((e) => e.key),
        extendTo,
      );
  const simulated = await server(network).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new RentError("The network could not price this extension. Try again shortly.", 502);
  }
  return rpc.assembleTransaction(tx, simulated).build().toXDR();
}

/** An unsigned transaction, ready for the person's own wallet. */
export async function prepare(source: string, action: RentAction): Promise<string> {
  if (!StrKey.isValidEd25519PublicKey(source))
    throw new RentError("That is not a Stellar account.");
  if (action.action === "extend") return prepareExtension(source, action);
  const { method, args } = await toCall(source, action);
  const account = await payer(TANK_NETWORK, source);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASES[TANK_NETWORK],
  })
    .addOperation(new Contract(tanksContract()).call(method, ...args))
    .setTimeout(300)
    .build();
  const simulated = await server(TANK_NETWORK).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulated))
    throw new RentError(readableError(simulated.error, method));
  return rpc.assembleTransaction(tx, simulated).build().toXDR();
}

/** The contract a transaction calls, if a call is all it does. */
function calledContract(tx: Transaction): string | null {
  const [op, ...others] = tx.operations;
  if (op?.type !== "invokeHostFunction" || others.length > 0) return null;
  if (op.func.switch().name !== "hostFunctionTypeInvokeContract") return null;
  return Address.fromScAddress(op.func.invokeContract().contractAddress()).toString();
}

/** Orbital's own rent contracts on a network. */
function ownContracts(network: RentNetwork): string[] {
  return [RENT_CONTRACTS[network]?.tanks, ...extenders(network)].filter((id) => id != null);
}

function extenders(network: RentNetwork): string[] {
  const current = RENT_EXTENDERS[network];
  return [...(current ? [current] : []), ...EARLIER_EXTENDERS[network]];
}

/** Only relays rent payments, so this is not an open relay. */
function assertRentCall(tx: Transaction, network: RentNetwork): void {
  const [op, ...others] = tx.operations;
  if (op?.type === "extendFootprintTtl" && others.length === 0) return;
  const called = calledContract(tx);
  if (called && ownContracts(network).includes(called)) return;
  throw new RentError("Only rent transactions can be sent here.");
}

const CONFIRM_ATTEMPTS = 20;
const CONFIRM_INTERVAL_MS = 1_000;

export async function submit(
  signedXdr: string,
  network: RentNetwork = TANK_NETWORK,
): Promise<{ hash: string; result: string | null }> {
  let tx: Transaction;
  try {
    tx = new Transaction(signedXdr, NETWORK_PASSPHRASES[network]);
  } catch {
    throw new RentError("That transaction could not be read.");
  }
  assertRentCall(tx, network);
  const rpcServer = server(network);
  const sent = await rpcServer.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new RentError(
      sent.errorResult?.result().switch().name === "txInsufficientBalance"
        ? "This account does not have enough XLM."
        : "The network rejected this transaction. Nothing was paid.",
    );
  }
  if (sent.status === "TRY_AGAIN_LATER") {
    throw new RentError("The network is busy. Nothing was sent; try again.", 503);
  }
  for (let i = 0; i < CONFIRM_ATTEMPTS; i++) {
    const found = await rpcServer.getTransaction(sent.hash);
    if (found.status === "SUCCESS") {
      const value = found.returnValue ? scValToNative(found.returnValue) : null;
      return { hash: sent.hash, result: value === null ? null : String(value) };
    }
    if (found.status === "FAILED") {
      throw new RentError("The transaction failed. Only the network fee was charged.");
    }
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_INTERVAL_MS));
  }
  // Unknown, not failed: a retry could pay twice.
  throw new RentError(
    `Still waiting for the network. Check transaction ${sent.hash} before trying again.`,
    504,
  );
}

/** One event of Orbital's rent contracts as a receipt line, or `null` for others. */
export function toReceiptLine(topics: xdr.ScVal[], value: xdr.ScVal): ReceiptLine | null {
  const [name, first, second] = topics.map((t) => scValToNative(t) as unknown);
  const data = scValToNative(value) as Record<string, string | bigint | number>;
  const tank = typeof first === "bigint" ? Number(first) : undefined;
  switch (name) {
    case "renewed":
      return {
        kind: "renewed",
        tank,
        target: second as string,
        account: data.keeper as string,
        amount: String(data.reward),
        sources: {
          usage: String(data.from_usage),
          funders: String(data.from_funders),
          savings: String(data.from_savings),
        },
        renewedAt: Number(data.renewed_at),
        liveUntil: Number(data.live_until),
      };
    case "funded":
    case "paid":
    case "refunded":
      return { kind: name, tank, account: second as string, amount: String(data.amount) };
    case "saved":
    case "withdrawn":
      return { kind: name, account: first as string, amount: String(data.amount) };
    case "extended":
      return {
        kind: "extended",
        target: first as string,
        account: second as string,
        renewedAt: Number(data.extended_at),
        liveUntil: Number(data.live_until),
      };
    case "opened":
      return { kind: "opened", tank, target: second as string, account: data.owner as string };
    case "code_approved":
      return { kind: "code_approved", tank, target: second as string };
    default:
      return null;
  }
}

/** What the network knows about a transaction, and the network's own clock. */
export async function getTransactionStatus(
  hash: string,
): Promise<{ status: "success" | "failed" | "unknown"; networkTime: number }> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new RentError("That is not a transaction hash.");
  const found = await server(TANK_NETWORK).getTransaction(hash);
  return {
    status:
      found.status === "SUCCESS" ? "success" : found.status === "FAILED" ? "failed" : "unknown",
    networkTime: Number(found.latestLedgerCloseTime),
  };
}

/** Rent the network charged for a whole transaction, if it says. */
function rentCharged(meta: xdr.TransactionMeta): string | undefined {
  const ext = meta.switch() === 4 ? meta.v4().sorobanMeta()?.ext() : undefined;
  return ext?.switch() === 1 ? ext.v1().rentFeeCharged().toString() : undefined;
}

/**
 * How many ledgers a transaction added to the life of what it extended. A
 * contract stops with its first entry to expire, so that one decides.
 */
export function ledgersAdded(meta: xdr.TransactionMeta): number | undefined {
  if (meta.switch() !== 4) return undefined;
  const before: number[] = [];
  const after: number[] = [];
  for (const operation of meta.v4().operations()) {
    for (const change of operation.changes()) {
      const kind = change.switch().name;
      if (kind !== "ledgerEntryState" && kind !== "ledgerEntryUpdated") continue;
      const data = (kind === "ledgerEntryState" ? change.state() : change.updated()).data();
      if (data.switch().name !== "ttl") continue;
      (kind === "ledgerEntryState" ? before : after).push(data.ttl().liveUntilLedgerSeq());
    }
  }
  return after.length === 0 ? 0 : Math.min(...after) - Math.min(...before);
}

/**
 * An extension made with the network's own operation as a receipt line, or
 * `null` for other transactions. Nothing in it says which site or tool was used.
 */
export function toExtensionLine(
  envelope: xdr.TransactionEnvelope,
  meta: xdr.TransactionMeta,
  ledger: number,
  network: RentNetwork,
): ReceiptLine | null {
  if (envelope.switch().name !== "envelopeTypeTx") return null;
  const tx = new Transaction(envelope, NETWORK_PASSPHRASES[network]);
  const [op, ...others] = tx.operations;
  if (op?.type !== "extendFootprintTtl" || others.length > 0) return null;
  const instance = envelope
    .v1()
    .tx()
    .ext()
    .sorobanData()
    .resources()
    .footprint()
    .readOnly()
    .find(
      (key) =>
        key.switch().name === "contractData" &&
        key.contractData().key().switch().name === "scvLedgerKeyContractInstance",
    );
  if (!instance) return null;
  return {
    kind: "extended",
    target: Address.fromScAddress(instance.contractData().contract()).toString(),
    account: tx.source,
    amount: rentCharged(meta),
    added: ledgersAdded(meta),
    renewedAt: ledger,
    liveUntil: ledger + op.extendTo,
  };
}

/** The receipt for a transaction, or `null` if the network no longer has it. */
export async function getReceipt(
  hash: string,
  network: RentNetwork = TANK_NETWORK,
): Promise<Receipt | null> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const found = await server(network).getTransaction(hash);
  if (found.status !== "SUCCESS") return null;
  const lines: ReceiptLine[] = [];
  for (const event of found.events.contractEventsXdr.flat()) {
    const id = event.contractId();
    if (!id || !ownContracts(network).includes(StrKey.encodeContract(id as unknown as Buffer))) {
      continue;
    }
    const body = event.body().v0();
    const line = toReceiptLine(body.topics(), body.data());
    if (line) lines.push(line);
  }
  const throughOrbital = lines.length > 0;
  if (throughOrbital) {
    // The event cannot know the price or the time gained. The transaction's
    // record has both, but only when the extension is all it did.
    const [line] = lines;
    if (line?.kind === "extended" && found.envelopeXdr.switch().name === "envelopeTypeTx") {
      const tx = new Transaction(found.envelopeXdr, NETWORK_PASSPHRASES[network]);
      if (extenders(network).includes(calledContract(tx) ?? "")) {
        line.amount = rentCharged(found.resultMetaXdr);
        line.added = ledgersAdded(found.resultMetaXdr);
      }
    }
  } else {
    const line = toExtensionLine(found.envelopeXdr, found.resultMetaXdr, found.ledger, network);
    if (!line) return null;
    lines.push(line);
  }
  // Payment events carry the tank, not the contract it is for.
  for (const line of lines) {
    if (!line.target && line.tank !== undefined) line.target = (await getTank(line.tank)).target;
  }
  return {
    hash,
    network,
    ledger: found.ledger,
    paidAt: new Date(Number(found.createdAt) * 1000).toISOString(),
    throughOrbital,
    lines,
  };
}

export type RentEvent = ReceiptLine & { hash: string; at: string };

const EVENT_WINDOW = 10_000;
const EVENT_WINDOWS = 12;

/** Events about `subject` over about the last week, newest first. */
async function recentEvents(
  network: RentNetwork,
  contractIds: string[],
  subject: xdr.ScVal,
): Promise<RentEvent[]> {
  const rpcServer = server(network);
  const { sequence: latest } = await rpcServer.getLatestLedger();
  const topics = [["*", subject.toXDR("base64"), "**"]];
  const windows = Array.from({ length: EVENT_WINDOWS }, (_, i) => latest - (i + 1) * EVENT_WINDOW);
  const pages = await Promise.allSettled(
    windows.map((startLedger) =>
      rpcServer.getEvents({
        startLedger,
        endLedger: startLedger + EVENT_WINDOW,
        filters: [{ type: "contract", contractIds, topics }],
        limit: 100,
      }),
    ),
  );
  // Older windows fall outside what the node keeps; the newest must be readable.
  if (pages[0]!.status === "rejected") {
    throw new RentError("Could not read recent payments. Try again shortly.", 502);
  }
  return pages
    .flatMap((p) => (p.status === "fulfilled" ? p.value.events : []))
    .flatMap((e) => {
      const line = toReceiptLine(e.topic, e.value);
      return line ? [{ ...line, hash: e.txHash, at: e.ledgerClosedAt }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** A tank's payments and renewals over about the last week, newest first. */
export async function getTankEvents(tank: number): Promise<RentEvent[]> {
  return recentEvents(TANK_NETWORK, [tanksContract()], u64(tank));
}

const MAX_EXTENSIONS_SHOWN = 10;

/** A contract's extensions through Orbital over about the last week, newest first. */
export async function getExtensions(network: RentNetwork, target: string): Promise<RentEvent[]> {
  const ids = extenders(network);
  if (ids.length === 0) return [];
  const events = await recentEvents(network, ids, address(target));
  return Promise.all(
    events.slice(0, MAX_EXTENSIONS_SHOWN).map(async (event) => {
      const receipt = await getReceipt(event.hash, network).catch(() => null);
      const line = receipt?.lines.find((l) => l.kind === "extended" && l.target === target);
      return { ...event, ...line };
    }),
  );
}

/** Stroops an account holds, or 0 if it does not exist yet. */
export async function getBalance(account: string): Promise<bigint> {
  if (!StrKey.isValidEd25519PublicKey(account)) {
    throw new RentError("That is not a Stellar account.");
  }
  const key = xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrAccountId() }),
  );
  const { entries } = await server(TANK_NETWORK).getLedgerEntries(key);
  return entries[0] ? BigInt(entries[0].val.account().balance().toString()) : 0n;
}
