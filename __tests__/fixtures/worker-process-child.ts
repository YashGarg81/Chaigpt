import { runWorkerProcess } from "../../scripts/agent-worker";

await runWorkerProcess({
  run: async ({ signal }) => {
    console.log("run");
    await new Promise<void>(resolve => signal.addEventListener("abort", () => { console.log("aborted"); resolve(); }, { once: true }));
  },
  disconnect: async () => { console.log("disconnect"); },
});
