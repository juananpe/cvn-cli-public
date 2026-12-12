/**
 * Profile command: reads CVN_NODE from env, launches browser,
 * extracts and displays personal identification data.
 *
 * Cookie resolution order:
 *   1. ~/.cvn-cli/cookies.json (populated by the Chrome extension)
 *   2. CVN_NODE / CVN_JSESSIONID environment variables
 *
 * Two modes:
 *   --direct   Uses direct GWT-RPC calls (fast, ~500ms)
 *   (default)  Uses Playwright browser (slower, ~3s, more reliable)
 */

import { ENV } from "./config.js";
import {
  launchCvnSession,
  extractIdentificationData,
  closeSession,
} from "./scraper.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { getProfile as getProfileDirect } from "./rpc-client.js";

/**
 * Resolve CVN cookies with fallback chain.
 *
 * Priority: extension-managed cache > environment variables.
 *
 * @returns {{ cvnNode: string, jsessionid: string|null }}
 */
function resolveCookies() {
  // 1. Try cookies last sent by the extension.
  const cache = loadCookieCache();
  if (cache && cache.cvnNode) {
    console.error("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }

  // 2. Try environment variables
  const envCvnNode = process.env[ENV.COOKIE];
  const envJsessionid = process.env[ENV.JSESSION_COOKIE];

  if (envCvnNode) {
    console.error("📁 Using cookies from environment variables");
    return { cvnNode: envCvnNode, jsessionid: envJsessionid || null };
  }

  // 3. Explain how to refresh the extension-managed cache.
  console.error("🔐 No cookies found in cache or environment.");
  try {
    const extracted = requireExtensionAuth({ quiet: true });
    return { cvnNode: extracted.cvnNode, jsessionid: extracted.jsessionid };
  } catch (err) {
    console.error(
      `\n❌ Could not load cookies: ${err.message}\n` +
        `\n` +
        `How to get your cookies manually:\n` +
        `  1. Open https://editor.cvn.fecyt.es in Chrome and log in\n` +
        `  2. Press F12 > Application tab > Cookies > https://editor.cvn.fecyt.es\n` +
        `  3. Copy the CVN_NODE value > set as CVN_NODE env var\n` +
        `  4. Copy the JSESSIONID value > set as CVN_JSESSIONID env var\n`,
    );
    process.exit(1);
  }
}

/**
 * Run the --profile command.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.headless] - Override headless mode
 * @param {boolean} [opts.direct] - Use direct GWT-RPC (no browser)
 */
export async function runProfile(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const jsonOutput = opts.json ?? false;
  const useDirect = opts.direct ?? false;

  const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
  const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);

  if (!jsessionid) {
    console.warn(
      `Warning: JSESSIONID is not available.\n` +
        `The CVN editor may not recognize your session.\n` +
        `Tip: Log in at https://editor.cvn.fecyt.es in Chrome, then run:\n` +
        `  cvn-cli --auth && cvn-cli --profile\n` +
        `Continuing anyway...\n`,
    );
  }

  let data;

  if (useDirect) {
    // --- Direct GWT-RPC mode (fast, no browser) ---
    console.error("Fetching profile via direct RPC...");
    data = await getProfileDirect({ cvnNode, jsessionid });

    if (!data) {
      console.error("Direct RPC failed. Try without --direct for browser fallback.");
      process.exit(1);
    }
  } else {
    // --- Playwright browser mode ---
    console.log("Launching browser...");

    let browser;
    try {
      const session = await launchCvnSession(
        { cvnNode, jsessionid },
        { headless, slowMo },
      );
      browser = session.browser;
      const { page } = session;

      console.log("Extracting data...");
      data = await extractIdentificationData(page);
      await closeSession(browser);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      if (
        err.message.includes("Timeout") ||
        err.message.includes("waitForSelector")
      ) {
        console.error(
          "\nTip: The CVN editor may have changed its DOM structure,\n" +
            "or your session cookies may have expired.\n" +
            "Try:\n" +
            "  1. Log in again at https://editor.cvn.fecyt.es\n" +
            "  2. Copy fresh cookies from DevTools > Application > Cookies\n" +
            "  3. Or run with CVN_HEADLESS=false to debug visually:\n" +
            "     CVN_HEADLESS=false cvn-cli --profile",
        );
      }
      process.exit(1);
    }
  }

  // --- Output ---
  if (jsonOutput) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(
      "\n\u2554\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2557",
    );
    console.log(
      "\u2551         CVN - Datos de Identificaci\u00f3n    \u2551",
    );
    console.log(
      "\u255a\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u255d",
    );
    console.log("");

    const fields = [
      [
        "Nombre completo",
        `${data.nombre || ""} ${data.primerApellido || ""} ${data.segundoApellido || ""}`.trim(),
      ],
      ["Sexo", data.sexo],
      ["Fecha de nacimiento", data.fechaNacimiento],
      ["Ciudad de nacimiento", data.ciudadNacimiento],
      ["DNI", data.dni],
      ["Correo electr\u00f3nico", data.email],
      ["Tel\u00e9fono", data.telefono],
      ["P\u00e1gina web", data.paginaWeb],
      ["ORCID", data.orcid],
      ["ResearcherID", data.researcherId],
      ["Direcci\u00f3n", data.direccion],
      ["C\u00f3digo postal", data.codigoPostal],
      ["Ciudad", data.ciudadContacto],
    ];

    for (const [label, value] of fields) {
      const displayValue = value || "\u2014";
      console.log(`  ${label.padEnd(22)} ${displayValue}`);
    }

    console.log("");
  }

  return data;
}
