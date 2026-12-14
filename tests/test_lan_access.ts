/**
 * El servidor debe poder abrirse desde otra computadora de la red local.
 * Uso: npx tsx tests/test_lan_access.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";

async function main() {
  const root = process.cwd();
  const pkg = readFileSync(join(root, "package.json"), "utf8");
  const config = readFileSync(join(root, "next.config.ts"), "utf8");
  const readme = readFileSync(join(root, "README.md"), "utf8");

  assert.ok(pkg.includes("next dev -H 0.0.0.0 -p 8090"), "dev escucha en la red local");
  assert.ok(pkg.includes("next start -H 0.0.0.0 -p 8090"), "start escucha en la red local");
  assert.equal(pkg.includes("-H 127.0.0.1"), false, "ya no queda limitado a 127.0.0.1");
  assert.ok(config.includes("allowedDevOrigins"));
  assert.ok(config.includes('"*.*.*.*"'), "acepta la IP de la red local");
  assert.ok(config.includes('"*"'), "acepta el nombre del equipo");
  assert.ok(readme.includes("IP-DE-ESTA-PC:8090"));

  const base = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
  const local = await fetch(`${base}/ingresar`);
  assert.equal(local.status, 200, "la pantalla de ingreso responde en local");

  const lanIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((addr) => addr && addr.family === "IPv4" && !addr.internal)
    .map((addr) => addr!.address);

  assert.ok(lanIps.length > 0, "hay una dirección de red para probar el acceso");

  for (const ip of lanIps) {
    const page = await fetch(`http://${ip}:8090/ingresar`);
    assert.equal(page.status, 200, `ingreso responde desde ${ip}`);
    const html = await page.text();
    assert.ok(
      html.includes("Ingres") || html.toLowerCase().includes("correo"),
      html.slice(0, 200),
    );

    const asset = html.match(/\/_next\/[^"' ]+/);
    assert.ok(asset, "la página de ingreso carga recursos de Next");
    const res = await fetch(`http://${ip}:8090${asset![0]}`, {
      headers: {
        origin: `http://${ip}:8090`,
        referer: `http://${ip}:8090/ingresar`,
      },
    });
    assert.notEqual(
      res.status,
      403,
      `recurso de desarrollo bloqueado para ${ip}: ${asset![0]}`,
    );
    assert.ok(res.status < 500, `recurso ${asset![0]} desde ${ip}: ${res.status}`);
  }

  console.log(`OK acceso en red local: ${lanIps.join(", ")}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
