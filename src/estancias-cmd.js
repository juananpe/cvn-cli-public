import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractEstanciasData } from "./estancias.js";
import { getEstancias as getEstanciasDirect } from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";

function resolveCookies() {
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    console.error("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }
  const envCvnNode = process.env[ENV.COOKIE];
  if (envCvnNode) {
    console.error("📁 Using cookies from environment variables");
    return {
      cvnNode: envCvnNode,
      jsessionid: process.env[ENV.JSESSION_COOKIE] || null,
    };
  }
  console.error("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const e = requireExtensionAuth({ quiet: true });
    return { cvnNode: e.cvnNode, jsessionid: e.jsessionid };
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(1);
  }
}

export async function runEstancias(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  let data;
  if (opts.direct) {
    console.error("Fetching estancias via direct RPC...");
    data = await getEstanciasDirect({ cvnNode, jsessionid });
    if (!data) {
      console.error("Direct RPC failed. Try without --direct.");
      process.exit(1);
    }
  } else {
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);
    console.log("Launching browser...");
    let browser;
    try {
      const s = await launchCvnSession(
        { cvnNode, jsessionid },
        { headless, slowMo },
      );
      browser = s.browser;
      console.log("Extracting estancias...");
      data = await extractEstanciasData(s.page);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    } finally {
      if (browser) await closeSession(browser);
    }
  }
  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(`\n╔══════════════════════════════════════════════════════╗`);
    console.log(`║   CVN - Estancias en centros públicos o privados     ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n  Total: ${data.length} estancias\n`);
    for (const [i, e] of data.entries()) {
      console.log(`  ${i + 1}. ${e.titulo}`);
      console.log(`     Entidad: ${e.entidadRealizacion}`);
      console.log(`     Objetivo: ${e.objetivo}`);
      console.log(`     Fecha: ${e.fecha}`);
      console.log("");
    }
  }
  return data;
}
