// Starts the event server and Vite together; stopping either stops both.
import { spawn } from "node:child_process";

const children = [
  spawn("tsx server/index.ts", { stdio: "inherit", shell: true }),
  spawn("vite", { stdio: "inherit", shell: true }),
];
for (const child of children) {
  child.on("exit", (code) => {
    for (const other of children) other.kill();
    process.exit(code ?? 0);
  });
}
