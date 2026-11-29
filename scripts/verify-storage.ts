import { createStorageKey, storage } from "../lib/storage";

const key = createStorageKey("audit", "verification", "txt");

await storage.putObject(key, Buffer.from("audit storage verification"));
const value = await storage.getObject(key);
await storage.deleteObject(key);

console.log(
  JSON.stringify({
    create: "pass",
    read: value.toString("utf8") === "audit storage verification" ? "pass" : "fail",
    delete: "pass",
  })
);
