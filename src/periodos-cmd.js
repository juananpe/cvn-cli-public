import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractPeriodosData } from "./periodos.js";
import {
  addPeriodosDirect,
  getPeriodos as getPeriodosDirect,
} from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import {
  addPeriodos,
  filterExistingPeriodos,
  loadPeriodosFile,
} from "./periodos-add.js";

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

export async function runPeriodos(opts = {}) {
  if (opts.add) {
    let all;
    try {
      all = loadPeriodosFile(opts.periodosFile);
    } catch (err) {
      console.error(`❌ ${err.message}`);
      process.exit(1);
    }

    const { cvnNode, jsessionid } = resolveCookies();

    console.error(
      `\n╔══════════════════════════════════════════════════════╗`,
    );
    console.error(
      `║   CVN - Añadir Quinquenios y Sexenio                 ║`,
    );
    console.error(`  Source: ${opts.periodosFile}\n`);
    console.error(
      `╚══════════════════════════════════════════════════════╝\n`,
    );

    let pending = all;
    const existing = await getPeriodosDirect({ cvnNode, jsessionid }).catch(
      () => null,
    );
    if (Array.isArray(existing)) {
      pending = filterExistingPeriodos(all, existing);
      const skipped = all.length - pending.length;
      if (skipped) {
        console.error(`  Skipping ${skipped} already-present periodo(s).`);
      }
    } else {
      console.warn(
        "  Could not read existing periodos; proceeding without duplicate filtering.",
      );
    }

    if (!pending.length) {
      const result = { success: true, added: 0, skipped: all.length };
      if (opts.json) console.log(JSON.stringify(result, null, 2));
      else console.log("\n✅ No new periodos to add.\n");
      return result;
    }

    if (opts.direct) {
      console.error("  Adding periodos via direct RPC...");
      const directResult = await addPeriodosDirect(
        { cvnNode, jsessionid },
        pending,
      );
      if (!directResult.ok) {
        console.error("\n❌ Failed while adding periodos via direct RPC.");
        if (opts.json) {
          console.log(JSON.stringify({ success: false, ...directResult }, null, 2));
        }
        process.exit(1);
      }
      const result = {
        success: true,
        added: directResult.results.length,
        skipped: all.length - pending.length,
        results: directResult.results,
      };
      if (opts.json) console.log(JSON.stringify(result, null, 2));
      else console.log(`\n✅ Added ${directResult.results.length} periodo(s).\n`);
      return result;
    }

    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);
    const results = await addPeriodos(
      { cvnNode, jsessionid },
      pending,
      { headless, slowMo, capturePayload: opts.capture ?? false },
    );

    const failed = results.filter((r) => !r.ok);
    if (failed.length) {
      console.error("\n❌ Failed while adding periodos.");
      if (opts.json) {
        console.log(JSON.stringify({ success: false, results }, null, 2));
      }
      process.exit(1);
    }

    const result = {
      success: true,
      added: results.length,
      skipped: all.length - pending.length,
      results,
    };
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`\n✅ Added ${results.length} periodo(s).\n`);
    return result;
  }

  const { cvnNode, jsessionid } = resolveCookies();
  let data;
  if (opts.direct) {
    console.error("Fetching períodos via direct RPC...");
    data = await getPeriodosDirect({ cvnNode, jsessionid });
    if (!data) {
      console.error("Direct RPC failed.");
      process.exit(1);
    }
  } else {
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    console.log("Launching browser...");
    let browser;
    try {
      const s = await launchCvnSession(
        { cvnNode, jsessionid },
        { headless, slowMo: parseInt(process.env[ENV.SLOW_MO] || "0", 10) },
      );
      browser = s.browser;
      console.log("Extracting períodos...");
      data = await extractPeriodosData(s.page);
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
    console.log(
      `\n╔══════════════════════════════════════════════════════════════╗`,
    );
    console.log(
      `║   CVN - Períodos de actividad investigadora                 ║`,
    );
    console.log(
      `╚══════════════════════════════════════════════════════════════╝`,
    );
    console.log(`\n  Total: ${data.length} períodos\n`);
    for (const [i, p] of data.entries()) {
      console.log(`  ${i + 1}. ${p.titulo}`);
      console.log(`     Entidad: ${p.entidad}`);
      console.log(`     Tipo: ${p.tipoEntidad}`);
      console.log(`     Fecha: ${p.fecha}`);
      console.log("");
    }
  }
  return data;
}
