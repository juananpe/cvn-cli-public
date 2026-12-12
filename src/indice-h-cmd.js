/**
 * --indice-h command: scrape the user's H-Index from Google Scholar and add it
 * to the "Producción científica" → "Índice H" DataGrid via direct GWT-RPC.
 *
 * Section 060.010.000.000. Reads GOOGLE_SCHOLAR_URL from the environment.
 */

import {
  getIndiceHList,
  addIndiceHDirect,
} from "./rpc-client.js";
import { fetchGoogleScholarProfile } from "./google-scholar.js";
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

/** Map a --source label to the literal stored in the Fuente field. */
const FUENTES = {
  google: "GOOGLE SCHOLAR",
  scopus: "SCOPUS",
  wos: "WOS",
  otros: "Otros",
};

export async function runIndiceH(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const source = opts.source || "google";
  const fuente = FUENTES[source] || source;

  // --- Add flow: scrape Scholar → persistirBeans ---
  if (opts.add) {
    let hIndex = opts.hIndex;
    if (hIndex == null) {
      const url = process.env.GOOGLE_SCHOLAR_URL;
      if (!url) {
        console.error(
          "❌ GOOGLE_SCHOLAR_URL is not set. Add it to your .env, or pass --h-index <N>.",
        );
        process.exit(1);
      }
      console.error(`🔎 Scraping H-Index from Google Scholar...\n   ${url}`);
      const headless = opts.headless ?? true;
      try {
        const profile = await fetchGoogleScholarProfile({ url, headless });
        hIndex = profile.hIndex;
        console.error(
          `   ${profile.name || "(profile)"} → h-index: ${profile.hIndex}` +
            (profile.hIndex5y ? ` (since 2021: ${profile.hIndex5y})` : ""),
        );
      } catch (err) {
        console.error(`❌ Could not scrape Google Scholar: ${err.message}`);
        console.error(
          "   Tip: pass --h-index <N> to skip the scrape and set the value directly.",
        );
        process.exit(1);
      }
    }

    const now = new Date();
    const fecha = {
      month: now.getMonth() + 1,
      year: now.getFullYear(),
    };

    console.error(
      `\n╔══════════════════════════════════════════════════════╗`,
    );
    console.error(
      `║  CVN - Añadir Índice H (Producción científica)       ║`,
    );
    console.error(
      `╚══════════════════════════════════════════════════════╝\n`,
    );
    console.error(
      `  → valor: ${hIndex}  fuente: ${fuente}  fecha: ${String(fecha.month).padStart(2, "0")}/${fecha.year}`,
    );

    // Warn if a row for this source already exists (no auto-update yet — see note).
    const existing = await getIndiceHList({ cvnNode, jsessionid });
    if (existing) {
      const dup = existing.filter((r) => r.fuente === fuente);
      if (dup.length) {
        console.warn(
          `  ⚠️  Ya existe una fila ${fuente} (valor=${dup.map((d) => d.valor).join(",")}, itemId=${dup.map((d) => d.itemId).join(",")}).`,
        );
        console.warn(
          `     Se añadirá una nueva fila de todos modos. (El borrado/actualización de filas no está implementado en modo --direct.)`,
        );
      }
    }

    console.error("  Adding Índice H via direct RPC...");
    const res = await addIndiceHDirect({ cvnNode, jsessionid }, { hIndex, fuente, fecha });
    if (!res.ok) {
      console.error("\n❌ Failed to add Índice H.");
      if (res.error) console.error(`   Server: ${res.error}`);
      process.exit(1);
    }

    const fechaStr = `${String(fecha.month).padStart(2, "0")}/${fecha.year}`;
    if (opts.json) {
      console.log(
        JSON.stringify({ success: true, hIndex, fuente, fecha: fechaStr }, null, 2),
      );
    } else {
      console.log(
        `\n✅ ${fuente} H-Index set to ${hIndex} (fecha: ${fechaStr})\n`,
      );
    }
    return { success: true, hIndex, fuente, fecha: fechaStr };
  }

  // --- List flow (default): show existing rows ---
  console.error("Fetching Índice H rows via direct RPC...");
  const rows = await getIndiceHList({ cvnNode, jsessionid });
  if (!rows) {
    console.error("Direct RPC failed.");
    process.exit(1);
  }
  if (opts.json) {
    console.log(JSON.stringify(rows, null, 2));
    return rows;
  }
  console.log(`\n╔══════════════════════════════════════════════════════╗`);
  console.log(`║  CVN - Índice H (Producción científica)              ║`);
  console.log(`╚══════════════════════════════════════════════════════╝\n`);
  if (!rows.length) {
    console.log("  (empty — no Índice H rows)\n");
    return rows;
  }
  for (const r of rows) {
    console.log(
      `  • h=${r.valor || "—"}  fuente=${r.fuente || "(empty)"}  fecha=${r.fecha || "—"}  [itemId ${r.itemId}]`,
    );
  }
  console.log("");
  return rows;
}
