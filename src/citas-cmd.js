/**
 * --publicaciones --add-citas command:
 *
 * Adds the Google Scholar citation count to an existing publication identified
 * by its DOI.
 *
 * Flow:
 *   1. Resolve the publication's title from CrossRef.
 *   2. Scrape the Google Scholar profile → match the paper by title → citation count.
 *   3. Find the publication in CVN by title.
 *   4. Add a Citas row: Fuente = Otros, Otros = "Google Scholar", Citas = count.
 *      - Browser mode (default): Playwright fills the CVN form.
 *      - Direct mode (--direct): GWT-RPC merge (adds Citas sub-beans to the
 *        publication's full persistirBeans).
 */

import { getPublicaciones, addCitasDirect } from "./rpc-client.js";
import { fetchDoiMetadata } from "./doi-lookup.js";
import {
  fetchGoogleScholarProfile,
  findPaperCitations,
} from "./google-scholar.js";
import { addCitas } from "./citas.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { ENV } from "./config.js";

function resolveCookies() {
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }
  const envCvnNode = process.env[ENV.COOKIE];
  if (envCvnNode) {
    return {
      cvnNode: envCvnNode,
      jsessionid: process.env[ENV.JSESSION_COOKIE] || null,
    };
  }
  try {
    const e = requireExtensionAuth({ quiet: true });
    return { cvnNode: e.cvnNode, jsessionid: e.jsessionid };
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(1);
  }
}

/**
 * Find the publication whose title best matches the CrossRef title.
 */
async function findPublicationByTitle(cookies, crTitle) {
  const rows = await getPublicaciones(cookies);
  if (!rows) return null;
  const norm = (s) =>
    (s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const matches = rows.filter((row) => norm(row.titulo) === norm(crTitle));
  return matches.length === 1 && matches[0].itemId ? matches[0] : null;
}

/**
 * Run the --add-citas flow.
 * @param {object} opts - { doi, direct, headless, json }
 */
export async function runAddCitas(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const cookies = { cvnNode, jsessionid };

  if (!opts.doi) {
    console.error("❌ --add-citas requires --doi <doi>");
    process.exit(1);
  }

  console.error(`\n╔══════════════════════════════════════════════════╗`);
  console.error(`║   CVN - Añadir Citas (Google Scholar) vía DOI    ║`);
  console.error(`╚══════════════════════════════════════════════════╝\n`);

  // 1. Resolve the title via CrossRef.
  console.error(`🔎 Consultando CrossRef para: ${opts.doi}`);
  const crMeta = await fetchDoiMetadata(opts.doi);
  if (!crMeta?.titulo) {
    console.error("❌ No se pudo obtener el título del DOI (CrossRef).");
    process.exit(1);
  }
  console.error(`   → "${crMeta.titulo.slice(0, 70)}"`);

  // 2. Scrape Google Scholar profile + match the paper.
  let count = Number(opts.citationCount);
  let paperTitle = crMeta.titulo;
  if (opts.citationCount === undefined) {
    try {
      const profile = await fetchGoogleScholarProfile({
        url: process.env.GOOGLE_SCHOLAR_URL,
        headless: opts.headless ?? process.env[ENV.HEADLESS] !== "false",
      });
      const paper = findPaperCitations(profile, crMeta.titulo);
      if (!paper) throw new Error("No se encontró el artículo en Google Scholar.");
      count = paper.citations;
      paperTitle = paper.title;
    } catch (err) {
      console.error(`❌ ${err.message} Puedes indicar la cifra verificada con --citation-count.`);
      process.exit(1);
    }
  }
  if (count === 0) {
    console.error("Google Scholar registra 0 citas. No se modificó el CV.");
    if (opts.json) console.log(JSON.stringify({ success: true, skipped: true, count, paperTitle }));
    return;
  }

  // 3. Find the publication in CVN by title.
  console.error(`\n🔎 Buscando la publicación en CVN...`);
  const found = await findPublicationByTitle(cookies, crMeta.titulo);
  if (!found) {
    console.error(
      `❌ No se encontró la publicación en CVN.\n` +
        `   Título buscado: "${crMeta.titulo.slice(0, 70)}".\n` +
        `   ¿Está la publicación ya añadida al CVN?`,
    );
    process.exit(1);
  }
  console.error(
    `   → Encontrada (itemId ${found.itemId}): "${(found.titulo || "").slice(0, 60)}"\n`,
  );

  // 4. Add the Citas row.
  if (opts.direct) {
    console.error("  Añadiendo vía direct RPC (merge)...");
    const result = await addCitasDirect(cookies, {
      itemId: found.itemId,
      count,
    });
    if (!result.ok) {
      console.error("\n❌ No se pudieron añadir las Citas (direct mode).");
      process.exit(1);
    }
  } else {
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const ok = await addCitas(cookies, {
      titulo: found.titulo,
      count,
      headless,
    });
    if (!ok) {
      console.error("\n❌ No se pudieron añadir las Citas.");
      process.exit(1);
    }
  }

  console.error(`✅ Citas (Google Scholar): ${count} — ${paperTitle}`);
  if (opts.json) {
    console.log(
      JSON.stringify({ success: true, count, paperTitle, doi: opts.doi }, null, 2),
    );
  }
}
