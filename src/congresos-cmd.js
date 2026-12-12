/**
 * --congresos command: extract congresos from the CVN editor.
 */

import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractCongresosData } from "./congresos.js";
import {
  addCongresoDirect,
  getCongresos as getCongresosDirect,
} from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { loadCongresoFile } from "./congreso-file.js";
import { addCongreso } from "./congresos-add.js";

function resolveCookies() {
  const cache = loadCookieCache();
  if (cache && cache.cvnNode) {
    console.error("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }

  const envCvnNode = process.env[ENV.COOKIE];
  const envJsessionid = process.env[ENV.JSESSION_COOKIE];
  if (envCvnNode) {
    console.error("📁 Using cookies from environment variables");
    return { cvnNode: envCvnNode, jsessionid: envJsessionid || null };
  }

  console.error("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const extracted = requireExtensionAuth({ quiet: true });
    return { cvnNode: extracted.cvnNode, jsessionid: extracted.jsessionid };
  } catch (err) {
    console.error(`\n❌ Could not load cookies: ${err.message}`);
    process.exit(1);
  }
}

export async function runCongresos(opts = {}) {
  if (opts.congresoFile && !opts.add) {
    console.error("❌ --congreso-file requires --congresos --add.");
    process.exit(1);
  }
  if (opts.add && !opts.congresoFile) {
    console.error("❌ --congresos --add requires --congreso-file <path>.");
    process.exit(1);
  }

  const { cvnNode, jsessionid } = resolveCookies();
  const jsonOutput = opts.json ?? false;
  const useDirect = opts.direct ?? false;

  if (opts.add) {
    let congreso;
    try {
      congreso = loadCongresoFile(opts.congresoFile);
    } catch (err) {
      console.error(`❌ ${err.message}`);
      process.exit(1);
    }

    console.error(`\n╔══════════════════════════════════════════════════════╗`);
    console.error(`║   CVN - Añadir trabajo presentado en congreso        ║`);
    console.error(`╚══════════════════════════════════════════════════════╝\n`);
    console.error(`  ${congreso.titulo}`);
    console.error(`  ${congreso.nombreCongreso} — ${congreso.fecha}\n`);

    let ok;
    if (useDirect) {
      console.error("  Adding congreso via direct RPC...");
      ok = await addCongresoDirect({ cvnNode, jsessionid }, congreso);
    } else {
      const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
      const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);
      ok = await addCongreso({ cvnNode, jsessionid }, congreso, {
        headless,
        slowMo,
        capturePayload: opts.capture ?? false,
      });
    }
    if (!ok) {
      console.error("\n❌ Failed to add congreso.");
      process.exit(1);
    }
    const result = { success: true, congreso };
    if (jsonOutput) console.log(JSON.stringify(result, null, 2));
    else console.log("\n✅ Congreso added.\n");
    return result;
  }

  let data;

  if (useDirect) {
    // --- Direct GWT-RPC mode ---
    console.error("Fetching congresos via direct RPC...");
    data = await getCongresosDirect({ cvnNode, jsessionid });

    if (!data) {
      console.error(
        "Direct RPC failed. Try without --direct for browser fallback.",
      );
      process.exit(1);
    }
  } else {
    // --- Playwright browser mode ---
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);

    console.log("Launching browser...");

    let browser;
    try {
      const session = await launchCvnSession(
        { cvnNode, jsessionid },
        { headless, slowMo },
      );
      browser = session.browser;
      const { page } = session;

      console.log("Extracting congresos...");
      data = await extractCongresosData(page);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    } finally {
      if (browser) await closeSession(browser);
    }
  }

  // Output
  if (jsonOutput) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(`\n╔══════════════════════════════════════════════════════╗`);
    console.log(`║   CVN - Trabajos presentados en congresos            ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n  Total: ${data.length} congresos\n`);

    for (const [i, cong] of data.entries()) {
      console.log(`  ${i + 1}. ${cong.titulo}`);
      console.log(`     Entidad: ${cong.entidadOrganizadora}`);
      console.log(`     Congreso: ${cong.nombreCongreso}`);
      console.log(`     Fecha: ${cong.fecha}`);
      console.log("");
    }
  }

  return data;
}
