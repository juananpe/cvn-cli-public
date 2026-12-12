/**
 * --comites command: extract scientific committees from the CVN editor.
 */

import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractComitesData } from "./comites.js";
import { getComites as getComitesDirect } from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";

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

export async function runComites(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const jsonOutput = opts.json ?? false;
  const useDirect = opts.direct ?? false;

  let data;

  if (useDirect) {
    // --- Direct GWT-RPC mode ---
    console.error("Fetching comités via direct RPC...");
    data = await getComitesDirect({ cvnNode, jsessionid });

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

      console.log("Extracting comités...");
      data = await extractComitesData(page);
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
    console.log(`║   CVN - Comités científicos, técnicos y/o asesores   ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n  Total: ${data.length} comités\n`);

    for (const [i, c] of data.entries()) {
      console.log(`  ${i + 1}. ${c.titulo}`);
      console.log(`     Entidad: ${c.entidadAfiliacion}`);
      console.log(`     Tipo: ${c.tipoEntidad}`);
      console.log(`     Fecha fin: ${c.fechaFin}`);
      console.log("");
    }
  }

  return data;
}
