import { createServer } from "node:http";
import { flaky } from "./flaky.js";

const status = flaky(Number(process.env.FAILURES ?? 1));
createServer((req, res) => {
  const code = status();
  console.log(`${req.method} ${req.url} -> ${code}`);
  req.resume();
  res.writeHead(code).end();
}).listen(4000, () => console.log("receiver on :4000"));
