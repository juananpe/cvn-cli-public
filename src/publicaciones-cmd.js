/**
 * --publicaciones command: extract publications (Artículos, Capítulos, etc.)
 * from the CVN editor's Actividad Científica section.
 */

import { ENV } from "./config.js";
import { launchCvnSession, closeSession } from "./scraper.js";
import { extractPublicacionesData } from "./publicaciones.js";
import {
  getPublicaciones as getPublicacionesDirect,
  enrichPublicacionesWithDetail,
  addPublicacionDirect,
  addImpactoDirect,
} from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { fetchDoiMetadata, formatDoiMetadata } from "./doi-lookup.js";
import { addPublicacion } from "./publicaciones-add.js";
import { loadPublicationFile } from "./publication-file.js";

// Tipo code → human-readable label. Used in --detail mode when only the code
// is available from the detail RPC. Common CVN publication types.
const TIPO_LABELS = {
  "010": "Artículo",
  "020": "Artículo científico",
  "030": "Artículo de revisión",
  "040": "Carta al director",
  "050": "Comentario editorial",
  "060": "Reseña crítica",
  "070": "Editorial / Cartas al director",
  "080": "Capítulo de libro",
  "090": "Libro",
  100: "Trabajo presentado a un congreso",
  110: "Documento de trabajo / Informe técnico",
};

function tipoLabelFromCode(code) {
  if (!code) return "";
  return TIPO_LABELS[code] || `Tipo ${code}`;
}

function formatImpactSource(code, other) {
  if (code === "000") return "Web of Science (JCR) (000)";
  if ((code === "OTHERS" || code === "OTROS") && other)
    return `${other} (Otros)`;
  return code || other;
}

function formatCitationSource(code, other) {
  if (code === "OTHERS" && other) return `${other} (Otros)`;
  return code || other;
}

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

export async function runPublicaciones(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies();
  const jsonOutput = opts.json ?? false;
  const useDirect = opts.direct ?? false;
  const wantDetail = opts.detail ?? false;

  // --- Add publication via DOI or a manual JSON metadata file ---
  if (opts.add) {
    if (opts.doi && opts.publicationFile) {
      console.error("❌ Use either --doi or --publication-file, not both.");
      process.exit(1);
    }
    if (!opts.doi && !opts.publicationFile) {
      console.error(
        "❌ --add requires --doi <doi> or --publication-file <path>",
      );
      process.exit(1);
    }
    if (opts.publicationFile && !useDirect) {
      console.error("❌ --publication-file currently requires --direct.");
      process.exit(1);
    }

    console.error(`\n╔══════════════════════════════════════════════════╗`);
    console.error(
      opts.publicationFile
        ? `║   CVN - Añadir publicación desde JSON             ║`
        : `║   CVN - Añadir publicación vía DOI               ║`,
    );
    console.error(`╚══════════════════════════════════════════════════╝\n`);

    let meta;
    if (opts.publicationFile) {
      try {
        meta = loadPublicationFile(opts.publicationFile);
      } catch (err) {
        console.error(`❌ ${err.message}`);
        process.exit(1);
      }
    } else {
      meta = await fetchDoiMetadata(opts.doi);
      if (!meta) {
        console.error("❌ Could not fetch DOI metadata.");
        process.exit(1);
      }
    }

    // Step 2: Show metadata for confirmation
    console.error(`\n${formatDoiMetadata(meta)}\n`);

    if (!opts.json) {
      if (useDirect) {
        console.error("  Adding publication via direct RPC...");
      } else {
        console.error("  Adding publication via browser...");
      }
    }

    let previousIds;
    if (useDirect && meta.jcr) {
      const rows = await getPublicacionesDirect({ cvnNode, jsessionid });
      if (!rows) throw new Error("Could not check existing publications before adding JCR.");
      previousIds = new Set(rows.map((row) => row.itemId));
    }
    let ok;
    if (useDirect) {
      // Direct RPC mode — no browser needed (~0.5s)
      ok = await addPublicacionDirect({ cvnNode, jsessionid }, meta);
    } else {
      // Browser mode — Playwright fills the form (~15-20s)
      const headless = opts.headless ?? process.env[ENV.HEADLESS] !== "false";
      const slowMo = parseInt(process.env[ENV.SLOW_MO] || "0", 10);
      const capturePayload = opts.capture ?? false;
      ok = await addPublicacion({ cvnNode, jsessionid }, meta, {
        headless,
        slowMo,
        capturePayload,
      });
    }

    if (!ok) {
      console.error("\n❌ Failed to add publication.");
      process.exit(1);
    }

    if (useDirect && meta.jcr) {
      console.error("  Adding JCR data via direct RPC...");
      const rows = await getPublicacionesDirect({ cvnNode, jsessionid });
      const candidates = (rows || [])
        .filter((row) => row.titulo === meta.titulo && row.itemId && !previousIds.has(row.itemId));
      if (candidates.length !== 1) {
        console.error("\n❌ Publication was saved, but could not be found for the JCR update.");
        process.exit(1);
      }
      const impact = await addImpactoDirect(
        { cvnNode, jsessionid },
        { itemId: candidates[0].itemId, jcr: meta.jcr },
      );
      if (!impact.ok) {
        console.error("\n❌ Publication was saved, but adding its JCR data failed.");
        process.exit(1);
      }
    }

    if (opts.json) {
      console.log(JSON.stringify({ success: true, metadata: meta }, null, 2));
    }

    return meta;
  }

  // --detail only works in direct mode (browser mode has no detail RPC).
  if (wantDetail && !useDirect) {
    console.warn(
      "⚠️  --detail requires --direct (direct RPC). Ignoring --detail.",
    );
  }
  const fetchDetail = wantDetail && useDirect;

  let data;

  if (useDirect) {
    // --- Direct GWT-RPC mode ---
    console.error("Fetching publications via direct RPC...");
    data = await getPublicacionesDirect({ cvnNode, jsessionid });

    if (!data) {
      console.error(
        "Direct RPC failed. Try without --direct for browser fallback.",
      );
      process.exit(1);
    }

    if (fetchDetail) {
      const withId = data.filter((p) => p.itemId).length;
      console.error(
        `Fetching full details for ${withId} publications (one RPC each)...`,
      );
      await enrichPublicacionesWithDetail({ cvnNode, jsessionid }, data, {
        concurrency: 4,
        onProgress: (done, total) =>
          process.stderr.write(`\r   ${done}/${total} done`),
      });
      process.stderr.write("\n");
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

      console.log("Extracting publications...");
      data = await extractPublicacionesData(page);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    } finally {
      if (browser) await closeSession(browser);
    }
  }

  // --- Output ---
  if (jsonOutput) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(`\n╔══════════════════════════════════════════════════╗`);
    console.log(`║   CVN - Publicaciones, documentos científicos    ║`);
    console.log(`╚══════════════════════════════════════════════════╝`);
    console.log(`\n  Total: ${data.length} publicaciones\n`);

    for (const [i, pub] of data.entries()) {
      console.log(`  ${i + 1}. ${pub.titulo}`);
      console.log(`     Publicación: ${pub.nombrePublicacion}`);
      // In detail mode, show the tipo code alongside the label if known.
      const tipoLabel = pub.tipo || tipoLabelFromCode(pub.tipoCodigo);
      if (pub.tipoCodigo) {
        console.log(`     Tipo: ${tipoLabel} (${pub.tipoCodigo})`);
      } else {
        console.log(`     Tipo: ${tipoLabel}`);
      }
      console.log(
        `     Fecha: ${pub.fecha || (pub.year ? `??/${pub.year}` : "")}`,
      );

      // --- Detail fields (only present with --detail) ---
      if (pub.editorial) console.log(`     Editorial: ${pub.editorial}`);
      if (pub.soporteCodigo)
        console.log(`     Tipo de soporte: ${pub.soporteCodigo}`);
      if (pub.volumen || pub.paginas) {
        const parts = [];
        if (pub.volumen) parts.push(`Volumen: ${pub.volumen}`);
        if (pub.paginas) parts.push(`Páginas: ${pub.paginas}`);
        console.log(`     ${parts.join("   ")}`);
      }
      if (pub.issn) console.log(`     ISBN/ISSN: ${pub.issn}`);
      if (pub.doi) console.log(`     DOI: ${pub.doi}`);
      if (pub.autoresFirma) {
        console.log(`     Autores: ${pub.autoresFirma}`);
      }
      const firmaBits = [];
      if (pub.posicionFirma != null)
        firmaBits.push(`Posición de firma: ${pub.posicionFirma}`);
      if (pub.numTotalAutores != null)
        firmaBits.push(`Nº total de autores: ${pub.numTotalAutores}`);
      if (pub.gradoContribucion)
        firmaBits.push(`Grado de contribución: ${pub.gradoContribucion}`);
      if (firmaBits.length) console.log(`     ${firmaBits.join("   ")}`);

      if (pub.fuente) console.log(`     Fuente: ${pub.fuente}`);
      if (pub.tipoOtros)
        console.log(`     Tipo de producción, otros: ${pub.tipoOtros}`);
      if (pub.depositoLegal)
        console.log(`     Depósito legal: ${pub.depositoLegal}`);
      if (pub.coleccion) console.log(`     Colección: ${pub.coleccion}`);
      if (pub.url) console.log(`     URL: ${pub.url}`);
      if (pub.ciudadPublicacion)
        console.log(`     Ciudad de publicación: ${pub.ciudadPublicacion}`);
      if (pub.paisPublicacion)
        console.log(`     País de publicación: ${pub.paisPublicacion}`);
      if (pub.regionPublicacion)
        console.log(`     C. Autón./Reg. de publicación: ${pub.regionPublicacion}`);

      if (pub.indiceImpacto) {
        console.log(`     Índice de impacto:`);
        const impacto = pub.indiceImpacto;
        if (impacto.indice != null)
          console.log(`       Índice: ${impacto.indice}`);
        if (impacto.categoria)
          console.log(`       Categoría: ${impacto.categoria}`);
        const fuenteImpacto = formatImpactSource(
          impacto.fuente,
          impacto.fuenteOtros,
        );
        if (fuenteImpacto) console.log(`       Fuente: ${fuenteImpacto}`);
        if (impacto.posicion != null)
          console.log(`       Posición: ${impacto.posicion}`);
        if (impacto.numRevistas != null)
          console.log(`       Nº de revistas en la categoría: ${impacto.numRevistas}`);
        if (impacto.dentro25 != null)
          console.log(`       Revista dentro del 25%: ${impacto.dentro25 ? "Sí" : "No"}`);
      }

      if (pub.citas) {
        console.log(`     Citas:`);
        if (pub.citas.numero != null)
          console.log(`       Número: ${pub.citas.numero}`);
        const fuenteCitas = formatCitationSource(
          pub.citas.fuente,
          pub.citas.fuenteOtros,
        );
        if (fuenteCitas) console.log(`       Fuente: ${fuenteCitas}`);
      }
      if (pub.resenas) console.log(`     Reseñas en revistas: ${pub.resenas}`);
      if (pub.traducciones)
        console.log(`     Traducciones: ${pub.traducciones}`);
      if (pub.resultadosRelevantes)
        console.log(`     Resultados relevantes: ${pub.resultadosRelevantes}`);
      console.log("");
    }
  }

  return data;
}
