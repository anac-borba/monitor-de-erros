import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";

rmSync("aws/dist", { recursive: true, force: true });
for (const nome of ["receber", "processar", "painel", "vigia", "exportar"]) {
  await build({
    entryPoints: [`aws/src/${nome}.ts`], outfile: `aws/dist/${nome}/index.mjs`, bundle: true, format: "esm", platform: "node", target: "node24",
    external: ["@aws-sdk/*"],
    define: nome === "painel" ? { PAINEL_HTML: JSON.stringify(readFileSync("public/index.html", "utf8")), SDK_JS: JSON.stringify(readFileSync("sdk/monitor.js", "utf8")), SITUACAO_HTML: JSON.stringify(readFileSync("aws/situacao.html", "utf8")) } : {},
  });
}
