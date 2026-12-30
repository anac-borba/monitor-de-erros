import { createApp } from "../src/server.ts";
import { Monitor } from "../src/store.ts";

const mon = new Monitor(":memory:");
mon.createProject("Alvo", "https://alvo.exemplo", "chave-do-alvo");
createApp(mon, { adminToken: "teste", perMinute: 1e9 }).listen(8300, "127.0.0.1", () => console.log("pronto"));
