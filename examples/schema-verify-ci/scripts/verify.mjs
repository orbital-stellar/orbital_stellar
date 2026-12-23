import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Exit codes of `abi-registry verify`. */
export const MESSAGES = {
  0: "match: the schema matches the deployed contract",
  1: "mismatch: the schema disagrees with the deployed contract",
  2: "unverifiable: the contract has no embedded spec",
  3: "error: bad usage, unreadable schema, or an RPC failure",
};

export function verify(env, spawn = spawnSync, write = writeFileSync) {
  const missing = ["CONTRACT_ID", "SCHEMA_PATH", "NETWORK", "RPC_URL"].filter((k) => !env[k]);
  if (missing.length > 0) return { code: 3, message: `error: set ${missing.join(", ")}` };

  const result = spawn(
    "npx",
    [
      "--no-install",
      "abi-registry",
      "verify",
      env.CONTRACT_ID,
      "--schema",
      env.SCHEMA_PATH,
      "--network",
      env.NETWORK,
      "--rpc-url",
      env.RPC_URL,
      "--json",
    ],
    { encoding: "utf-8" },
  );
  write("verdict.json", result.stdout ?? "");
  const code = result.status ?? 3;
  const message = MESSAGES[code] ?? `error: verifier exited with ${code}`;
  return { code, message: result.stderr ? `${message}\n${result.stderr.trim()}` : message };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code, message } = verify(process.env);
  console.log(message);
  process.exit(code);
}
