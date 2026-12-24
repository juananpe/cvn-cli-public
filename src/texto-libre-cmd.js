import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractTextoLibreData, formatTextoLibre } from "./texto-libre.js";
import {
  getTextoLibre as getTextoLibreDirect,
  setTextoLibre as setTextoLibreDirect,
} from "./rpc-client.js";
import { loadTextoLibreFile } from "./texto-libre-file.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";

function resolveCookies({ json = false } = {}) {
  const log = json ? console.error : console.log;
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    log("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }

  const envCvnNode = process.env[ENV.COOKIE];
  const envJsessionid = process.env[ENV.JSESSION_COOKIE];
  if (envCvnNode) {
    log("📁 Using cookies from environment variables");
    return { cvnNode: envCvnNode, jsessionid: envJsessionid || null };
  }

  log("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const extracted = requireExtensionAuth({ quiet: true });
    return { cvnNode: extracted.cvnNode, jsessionid: extracted.jsessionid };
  } catch (err) {
    console.error(`\n❌ Could not load cookies: ${err.message}`);
    process.exit(1);
  }
}

export async function runTextoLibre(opts = {}) {
  const log = opts.json ? console.error : console.log;
  const { cvnNode, jsessionid } = resolveCookies({ json: opts.json });
  const useDirect = opts.direct ?? false;
  let data;

  if (opts.add) {
    if (!useDirect) {
      throw new Error("Writing texto libre requires --direct.");
    }
    const values = loadTextoLibreFile(opts.textoFile);
    const result = await setTextoLibreDirect({ cvnNode, jsessionid }, values);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log("✅ Texto libre guardado correctamente.");
    return result;
  }

  if (useDirect) {
    log("Fetching texto libre via direct RPC...");
    data = await getTextoLibreDirect({ cvnNode, jsessionid });
    if (!data) {
      console.error(
        "Direct RPC failed. Try without --direct for browser fallback.",
      );
      process.exit(1);
    }
  } else {
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);
    log("Launching browser...");

    let browser;
    try {
      const session = await launchCvnSession(
        { cvnNode, jsessionid },
        { headless, slowMo },
      );
      browser = session.browser;
      log("Extracting texto libre...");
      data = await extractTextoLibreData(session.page);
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
    const title = opts.raw
      ? "CVN - Resumen de texto libre y liderazgo (raw HTML)"
      : "CVN - Resumen de texto libre y liderazgo";
    const width = Math.max(54, title.length + 4);
    console.log(`\n╔${"═".repeat(width)}╗`);
    console.log(`║  ${title.padEnd(width - 2, " ")}║`);
    console.log(`╚${"═".repeat(width)}╝`);
    console.log(`\n${formatTextoLibre(data, { raw: opts.raw })}\n`);
  }

  return data;
}
