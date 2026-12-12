/**
 * DOI metadata lookup via CrossRef API.
 *
 * Fetches publication metadata from https://api.crossref.org/works/{doi}
 * and maps it to CVN publication fields.
 */

const CROSSREF_API = "https://api.crossref.org/works/";

/**
 * Fetch metadata for a DOI from CrossRef.
 * @param {string} doi - DOI string (with or without https://doi.org/ prefix)
 * @returns {Promise<object|null>} Mapped metadata or null if not found
 */
export async function fetchDoiMetadata(doi) {
  // Normalize DOI: strip URL prefix if present
  const cleanDoi = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, "").trim();

  console.error(`  🔍 Looking up DOI: ${cleanDoi}`);

  const resp = await fetch(`${CROSSREF_API}${encodeURIComponent(cleanDoi)}`, {
    headers: {
      "User-Agent": "cvn-cli/0.1.0 (mailto:cvn-cli@example.com)",
      Accept: "application/json",
    },
  });

  if (!resp.ok) {
    if (resp.status === 404) {
      console.error(`  ❌ DOI not found: ${cleanDoi}`);
      return null;
    }
    console.error(`  ❌ CrossRef API error: HTTP ${resp.status}`);
    return null;
  }

  const json = await resp.json();
  if (json.status === "failed") {
    console.error(`  ❌ CrossRef returned failed: ${json.message}`);
    return null;
  }

  const msg = json.message;
  console.error(`  ✅ Found: "${msg.title?.[0]?.slice(0, 80) || "unknown"}"`);

  return mapCrossRefToCvn(msg, cleanDoi);
}

/**
 * Map CrossRef metadata to CVN publication fields.
 *
 * CVN field codes (from getResultadosForEditControl, section 060.010.010.000):
 *   060.010.010.010 → Tipo de producción
 *   060.010.010.020 → Fecha de publicación
 *   060.010.010.140 → Fuente (import source)
 *   060.010.010.030 → Título de la publicación
 *   060.010.010.070 → Tipo de soporte
 *   060.010.010.210 → Nombre de la publicación (journal/book name)
 *   060.010.010.100 → Volumen
 *   060.010.010.080 → Página inicial-final
 *   060.010.010.090 → Autores
 *   060.010.010.160 → ISBN/ISSN (CvnExternalPKIdBean subtype 010)
 *   060.010.010.400 → Digital publication identifier (DOI subtype 040)
 *
 * Reference tables:
 *   CVN_PUBLICATION_A → Tipo de producción (020=Artículo científico, 004=Capítulo de libro, etc.)
 *   CVN_SUPPORT_B → Tipo de soporte (057=Revista, 032=Libro, etc.)
 */
function mapCrossRefToCvn(msg, doi) {
  const result = {
    doi,
    issns: [],
    titulo: "",
    nombrePublicacion: "",
    tipo: "",
    tipoCodigo: "",
    soporte: "",
    soporteCodigo: "",
    fecha: "",
    volumen: "",
    paginas: "",
    autores: [],
    editorial: "",
  };

  // Title
  result.titulo = msg.title?.[0] || msg["container-title"]?.[0] || "";

  // Container (journal/book name)
  result.nombrePublicacion = msg["container-title"]?.[0] || "";

  // DOI
  result.doi = msg.DOI || doi;

  // Crossref may return both print and electronic ISSNs, but CVN validates
  // this field as a single chosen ISSN and rejects the form when both are
  // stored as "ISSN duplicados". Prefer the print identifier when Crossref
  // exposes its type, otherwise retain the first unique ISSN.
  const typedIssns = Array.isArray(msg["issn-type"]) ? msg["issn-type"] : [];
  const printIssn = typedIssns.find((entry) => entry?.type === "print")?.value;
  const uniqueIssns = [
    ...new Set((msg.ISSN || []).map((value) => String(value).trim())),
  ].filter(Boolean);
  result.issns = [printIssn || uniqueIssns[0]].filter(Boolean);

  // Date — prefer published-print, fallback to published-online, then created
  const dateParts =
    msg["published-print"]?.["date-parts"]?.[0] ||
    msg["published-online"]?.["date-parts"]?.[0] ||
    msg.created?.["date-parts"]?.[0];
  if (dateParts) {
    const [year, month, day] = dateParts;
    result.fecha = day
      ? `${String(day).padStart(2, "0")}/${String(month || 1).padStart(2, "0")}/${year}`
      : `${String(month || 1).padStart(2, "0")}/${year}`;
  }

  // Volume
  result.volumen = msg.volume || "";

  // Pages
  if (msg.page) {
    // CrossRef sometimes returns "123-45" or "123--45" or just "123"
    result.paginas = msg.page.replace("--", "-").replace(/\s/g, "");
  }

  // Authors
  if (msg.author) {
    result.autores = msg.author.map((a) => ({
      nombre: a.given || "",
      apellido1: a.family || "",
      apellido2: "",
    }));
  }

  // Publisher → Editorial
  result.editorial = msg.publisher || "";

  // Type mapping: CrossRef type → CVN publication type code
  const crType = msg.type || "";
  const typeMap = {
    "journal-article": {
      codigo: "020",
      nombre: "Artículo científico",
      soporte: "057",
      soporteNombre: "Revista",
    },
    "book-chapter": {
      codigo: "004",
      nombre: "Capítulo de libro",
      soporte: "032",
      soporteNombre: "Libro",
    },
    book: {
      codigo: "032",
      nombre: "Libro o monografía científica",
      soporte: "032",
      soporteNombre: "Libro",
    },
    "proceedings-article": {
      codigo: "020",
      nombre: "Artículo científico",
      soporte: "057",
      soporteNombre: "Revista",
    },
    report: {
      codigo: "018",
      nombre: "Informe científico-técnico",
      soporte: "018",
      soporteNombre: "Documento o Informe científico-técnico",
    },
    dataset: {
      codigo: "211",
      nombre: "Set de datos",
      soporte: "057",
      soporteNombre: "Revista",
    },
    review: {
      codigo: "206",
      nombre: "Revisión bibliográfica",
      soporte: "057",
      soporteNombre: "Revista",
    },
    "edited-book": {
      codigo: "208",
      nombre: "Edición científica",
      soporte: "032",
      soporteNombre: "Libro",
    },
    monograph: {
      codigo: "032",
      nombre: "Libro o monografía científica",
      soporte: "032",
      soporteNombre: "Libro",
    },
    "reference-book": {
      codigo: "209",
      nombre: "Diccionario científico",
      soporte: "032",
      soporteNombre: "Libro",
    },
    dissertation: {
      codigo: "020",
      nombre: "Artículo científico",
      soporte: "057",
      soporteNombre: "Revista",
    },
    standard: {
      codigo: "018",
      nombre: "Informe científico-técnico",
      soporte: "018",
      soporteNombre: "Documento o Informe científico-técnico",
    },
  };

  const mapping = typeMap[crType] || typeMap["journal-article"]; // default to artículo
  result.tipo = mapping.nombre;
  result.tipoCodigo = mapping.codigo;
  result.soporte = mapping.soporteNombre;
  result.soporteCodigo = mapping.soporte;

  return result;
}

/**
 * Pretty-print DOI metadata for confirmation before adding.
 */
export function formatDoiMetadata(meta) {
  if (!meta) return "  No metadata found.";
  const tipo = meta.tipo
    ? `${meta.tipo} (${meta.tipoCodigo})`
    : meta.tipoCodigo || "—";
  const soporte = meta.soporte
    ? `${meta.soporte} (${meta.soporteCodigo})`
    : meta.soporteCodigo || "—";
  const lines = [
    `  Título:       ${meta.titulo}`,
    `  Publicación:  ${meta.nombrePublicacion}`,
    `  Tipo:         ${tipo}`,
    `  Soporte:      ${soporte}`,
    `  Fecha:        ${meta.fecha}`,
    `  Volumen:      ${meta.volumen}`,
    `  Páginas:      ${meta.paginas}`,
    `  DOI:          ${meta.doi || "—"}`,
    `  ISSN:         ${(meta.issns || []).join(", ")}`,
    `  Editorial:    ${meta.editorial}`,
    `  Autores:      ${meta.autores.length} → ${meta.autores
      .map((a) => `${a.apellido1}, ${a.nombre}`)
      .join("; ")
      .slice(0, 100)}`,
  ];
  return lines.join("\n");
}
