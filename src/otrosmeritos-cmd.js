import { getOtrosMeritos as getOtrosMeritosDirect } from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";

function resolveCookies() {
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    console.error("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }
  const envCvnNode = process.env.CVN_NODE;
  if (envCvnNode) {
    console.error("📁 Using cookies from environment variables");
    return {
      cvnNode: envCvnNode,
      jsessionid: process.env.CVN_JSESSIONID || null,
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

export async function runOtrosMeritos(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  console.error("Fetching otros méritos via direct RPC...");
  const data = await getOtrosMeritosDirect({ cvnNode, jsessionid });
  if (!data) {
    console.error("Direct RPC failed.");
    process.exit(1);
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(`\n╔══════════════════════════════════════════════════════╗`);
    console.log(`║   CVN - Otros méritos de la actividad investigadora  ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n${data.texto || "(empty)"}\n`);
  }
  return data;
}
