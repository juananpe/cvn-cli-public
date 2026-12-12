/**
 * --publicaciones --add-impacto command:
 *
 * Adds the JCR "Índice de impacto" data to an existing publication identified
 * by its DOI.
 *
 * Flow:
 *   1. Resolve the publication's title + itemId from the CVN list (direct RPC).
 *   2. Look up JCR data (impact factor, category, rank, quartile) via jcr.js.
 *   3. Add the "Índice de impacto" row to the publication:
 *        - Browser mode (default): Playwright fills the CVN form (reliable).
 *        - Direct mode (--direct): GWT-RPC merge (see note below).
 *
 * Fuente de impacto is hardcoded to WOS (JCR) — code "000".
 */

import {
  getProfile,
  getPublicaciones,
  getPublicacionDetail,
  addImpactoDirect,
} from "./rpc-client.js";
import { fetchJcrData } from "./jcr.js";
import { fetchDoiMetadata } from "./doi-lookup.js";
import { addImpacto } from "./impacto.js";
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
 * Find the publication whose title best matches the CrossRef title for `doi`.
 * Returns { itemId, titulo } or null.
 *
 * @param {object} cookies
 * @param {string} crTitle - CrossRef publication title (to match against the grid)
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

function normText(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function inferAuthorPosition(detail, profile) {
  const authors = detail?.autores || [];
  if (!authors.length) return null;
  if (Number(detail?.posicionFirma) > 0) return Number(detail.posicionFirma);

  const surname1 = normText(profile?.primerApellido);
  const surname2 = normText(profile?.segundoApellido);
  const name = normText(profile?.nombre);
  if (surname1 || surname2 || name) {
    let best = null;
    for (const author of authors) {
      const family = normText(author.firstFamilyName);
      const given = normText(author.givenName);
      const firma = normText(author.firma);
      let score = 0;
      if (surname1 && (family.includes(surname1) || firma.includes(surname1))) score += 3;
      if (surname2 && (family.includes(surname2) || firma.includes(surname2))) score += 2;
      if (name && given && given[0] === name[0]) score += 1;
      if (!best || score > best.score) best = { score, order: author.order };
    }
    if (best?.score >= 3) return best.order;
  }

  return authors.length === 1 ? 1 : null;
}

async function buildRequiredFieldDefaults(cookies, itemId) {
  const [detail, profile] = await Promise.all([
    getPublicacionDetail(cookies, itemId),
    getProfile(cookies),
  ]);
  if (!detail) return {};

  const numTotalAutores =
    Number(detail.numTotalAutores) ||
    (detail.autores?.length ? detail.autores.length : null);
  return {
    posicionFirma: inferAuthorPosition(detail, profile),
    numTotalAutores,
    gradoCodigo: detail.gradoCodigo || "070",
  };
}

/**
 * Run the --add-impacto flow.
 * @param {object} opts - { doi, direct, headless, json }
 */
export async function runAddImpacto(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const cookies = { cvnNode, jsessionid };

  if (!opts.doi) {
    console.error("❌ --add-impacto requires --doi <doi>");
    process.exit(1);
  }

  console.error(`\n╔══════════════════════════════════════════════════╗`);
  console.error(`║   CVN - Añadir Índice de impacto (JCR) vía DOI   ║`);
  console.error(`╚══════════════════════════════════════════════════╝\n`);

  // 1. Resolve the publication first. The CVN publication date is the
  // authoritative year for its JCR indicator; CrossRef may report the later
  // issue/volume year for an article published online the previous year.
  console.error("🔎 Buscando la publicación en CVN...");
  const crMeta = await fetchDoiMetadata(opts.doi);
  const crTitle = crMeta?.titulo || "";
  const found = crTitle
    ? await findPublicationByTitle(cookies, crTitle)
    : null;
  if (!found) {
    console.error(
      `❌ No se encontró la publicación en CVN.\n` +
        `   Título buscado: "${crTitle.slice(0, 70)}".\n` +
        `   ¿Está la publicación ya añadida al CVN? ` +
        `(usa --publicaciones --add --doi <DOI> primero)`,
    );
    process.exit(1);
  }
  const cvnDetail = await getPublicacionDetail(cookies, found.itemId);
  const cvnYear = Number(cvnDetail?.year) || null;
  console.error(
    `   → Encontrada (itemId ${found.itemId}, año CVN ${cvnYear || "?"}): ` +
      `"${(found.titulo || "").slice(0, 60)}"\n`,
  );

  // 2. Look up JCR data using the year stored in CVN.
  console.error(`🔎 Consultando JCR para: ${opts.doi}`);
  let jcr;
  try {
    jcr = await fetchJcrData(
      opts.doi,
      cvnYear ? { year: cvnYear } : {},
    );
  } catch (err) {
    if (/401|search-suggestion failed/i.test(err.message)) {
      console.error(
        "❌ Sesión de JCR caducada (HTTP 401).\n" +
          "   El comando usa la cookie `PSSID` de Clarivate (extraída de Chrome).\n" +
          "   Solución: abre https://jcr.clarivate.com en Chrome e inicia sesión,\n" +
          "   luego vuelve a ejecutar el comando.",
      );
      process.exit(1);
    }
    throw err;
  }
  if (!jcr || jcr.indiceImpacto == null || !jcr.categoria) {
    console.error(
      "❌ No se pudieron obtener datos JCR para este DOI.\n" +
        "   ¿El DOI es de un artículo en revista indexada en JCR?",
    );
    process.exit(1);
  }
  console.error(
    `   → ${jcr.journalName} (${jcr.year}): JIF=${jcr.indiceImpacto}, ` +
      `${jcr.categoria}, pos=${jcr.posicion}/${jcr.numRevistas}, ` +
      `${jcr.quartile} (dentro25=${jcr.dentro25 ? "Sí" : "No"})\n`,
  );

  // 3. Add the impacto row.
  if (opts.direct) {
    console.error("  Añadiendo vía direct RPC (merge)...");
    const result = await addImpactoDirect(cookies, {
      itemId: found.itemId,
      jcr,
    });
    if (!result.ok) {
      if (!result.requiresBrowser) {
        console.error("\n❌ No se pudo añadir el Índice de impacto (direct mode).");
        process.exit(1);
      }

      console.warn(
        "  ⚠️  El registro contiene bloques opcionales que el merge directo " +
          "no puede reconstruir con seguridad. Continuando con el formulario completo...",
      );
      const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
      const ok = await addImpacto(cookies, {
        titulo: found.titulo,
        itemId: found.itemId,
        jcr,
        requiredFields: await buildRequiredFieldDefaults(cookies, found.itemId),
        headless,
        capturePayload: opts.capture ?? false,
      });
      if (!ok) {
        console.error("\n❌ No se pudo añadir el Índice de impacto con el formulario.");
        process.exit(1);
      }
    }
  } else {
    const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
    const ok = await addImpacto(cookies, {
      titulo: found.titulo,
      itemId: found.itemId,
      jcr,
      requiredFields: await buildRequiredFieldDefaults(cookies, found.itemId),
      headless,
      capturePayload: opts.capture ?? false,
    });
    if (!ok) {
      console.error("\n❌ No se pudo añadir el Índice de impacto.");
      process.exit(1);
    }
  }

  console.error(
    `\n✅ Índice de impacto (WOS/JCR) añadido: ` +
      `IF=${jcr.indiceImpacto}, cat=${jcr.categoria}, ` +
      `pos=${jcr.posicion}/${jcr.numRevistas}, ` +
      `Q1=${jcr.dentro25 ? "SÍ" : "NO"}`,
  );
  if (opts.json) {
    console.log(JSON.stringify({ success: true, jcr }, null, 2));
  }
}
