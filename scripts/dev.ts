import { spawn } from "node:child_process";

const command = process.execPath;
const next = spawn(command, ["x", "next", "dev", "--webpack"], { stdio: "inherit", env: process.env });
const worker = spawn(command, ["run", "scripts/agent-worker.ts"], { stdio: "inherit", env: process.env });
let stopping = false;
const stop = () => { if (stopping) return; stopping = true; next.kill("SIGTERM"); worker.kill("SIGTERM"); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
next.on("exit", (code) => { if (!stopping) { stop(); process.exit(code ?? 1); } });
worker.on("exit", (code) => { if (!stopping) { stop(); process.exit(code ?? 1); } });
