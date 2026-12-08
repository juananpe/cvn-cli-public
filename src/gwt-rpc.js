/**
 * GWT-RPC protocol handler.
 *
 * GWT-RPC is a custom serialization protocol used by Google Web Toolkit.
 * Request format:  version|flags|numTypes|baseURL|strongName|service|method|numArgs|argTypeIndices|argValues
 * Response format: //OK[serializedData, [stringTable], version, flags]
 *                  //EX[exceptionType, message]
 *
 * CVN-specific parser: extracts identification field values from
 * getResultadosForIdentifyControl responses by analyzing the string table.
 */

import { GWT } from "./config.js";

// --- Field code → output key mapping ---

const FIELD_MAP = {
  "000.010.000.010": { key: "apellidos", multi: true },
  "000.010.000.020": { key: "nombre" },
  "000.010.000.030": { key: "sexo" },
  "000.010.000.050": { key: "fechaNacimiento" },
  "000.010.000.100": { key: "dni" },
  "000.010.000.230": { key: "email" },
  "000.010.000.140": { key: "direccion" },
  "000.010.000.150": { key: "direccionResto" },
  "000.010.000.160": { key: "codigoPostal" },
  "000.010.000.170": { key: "ciudadContacto" },
  "000.010.000.090": { key: "ciudadNacimiento" },
  "000.010.000.210": { key: "telefono" },
  "000.010.000.250": { key: "paginaWeb" },
  "000.010.000.260": { key: "researcherId" },
  // ORCID is stored as part of CvnExternalPKBean, not a regular field.
  // We find it by pattern matching in the string table.
};

const SEX_MAP = { "000": "Hombre", "010": "Mujer" };

// --- Request builder ---

export function buildRpcRequest({
  service,
  method,
  strongName,
  args = [],
  argTypes = [],
}) {
  // GWT-RPC always has 1 implicit parameter (the return type / callback indicator)
  // plus the explicit parameters. Type indices: 1=system, 2=service, 3=method, 4=first explicit...
  const numTypes = argTypes.length + 4;
  const parts = [
    "7",
    "0",
    String(numTypes),
    "https://editor.cvn.fecyt.es/editor/gwtappbase/",
    strongName,
    service,
    method,
    String(args.length + 1), // +1 for the implicit parameter
  ];

  // Type indices: 2=?, 3=?, 4=?, then arg types start at 5
  // The implicit first param uses indices 2,3,4? No — the captured traffic shows:
  // getRol|1|2|3|4|0|  → paramCount=1, indices=[2,3,4], value=0
  // Actually for the implicit param, there seem to be 3 type indices (2,3,4) and value 0
  // For explicit params, each has 1 type index and 1 value
  // So the implicit param uses indices 2,3,4 and value 0
  parts.push("2", "3", "4"); // implicit param type indices
  for (let i = 0; i < args.length; i++) {
    parts.push(String(5 + i)); // explicit param type indices
  }

  // Values: implicit param = 0, then explicit params
  parts.push("0"); // implicit param value
  for (const arg of args) {
    if (typeof arg === "boolean") parts.push(arg ? "1" : "0");
    else parts.push(String(arg));
  }

  return parts.join("|") + "|";
}

// --- String table extraction ---

function extractStringTable(body) {
  const inner = body.startsWith("//OK") ? body.slice(5) : body;
  // Pattern: ,["...","..."],0,7]
  const match = inner.match(/,(\[".*?"\]),\d+,\d+\]$/s);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch {}
  }
  // Fallback: scan backwards for last ,[" pattern
  for (let i = inner.length - 1; i >= 0; i--) {
    if (inner[i] === "[" && (i === 0 || inner[i - 1] === ",")) {
      let depth = 1,
        j = i + 1;
      while (j < inner.length && depth > 0) {
        if (inner[j] === "[" && inner[j - 1] !== "\\") depth++;
        if (inner[j] === "]" && inner[j - 1] !== "\\") depth--;
        j++;
      }
      try {
        return JSON.parse(inner.substring(i, j));
      } catch {
        continue;
      }
    }
  }
  return [];
}

export function parseRpcResponse(body) {
  if (!body) return { ok: false, data: null, stringTable: [], error: "empty" };
  if (body.startsWith("//OK")) {
    return {
      ok: true,
      data: body,
      stringTable: extractStringTable(body),
      raw: true,
    };
  }
  if (body.startsWith("//EX")) {
    return { ok: false, data: null, stringTable: [], error: body.slice(5) };
  }
  return { ok: false, data: null, stringTable: [], error: "unknown format" };
}

// --- CVN profile parser ---

/**
 * Extract profile data from a getResultadosForIdentifyControl response.
 * Uses string table heuristics: field codes (000.010.000.XXX) are preceded
 * by their value in the string table.
 */
export function parseProfileResponse(body) {
  const { ok, stringTable } = parseRpcResponse(body);
  if (!ok || stringTable.length === 0) return null;

  let payload = [];
  try {
    const response = JSON.parse(body.slice(4));
    payload = response.slice(0, -3);
  } catch {}

  // Build field code → index lookup
  const fieldIdx = {};
  for (let i = 0; i < stringTable.length; i++) {
    const s = stringTable[i];
    if (typeof s === "string" && /^\d{3}\.\d{3}\.\d{3}\.\d{3}$/.test(s)) {
      fieldIdx[s] = i;
    }
  }

  function isValue(v) {
    // Skip Java type signatures like "com.example.ClassName/123456"
    // and field codes like "000.010.000.000"
    return (
      typeof v === "string" &&
      !/\.java\b/.test(v) && // type signature contains ".java" somewhere
      !/^[\w.]+\/\d+$/.test(v) && // package.ClassName/12345 pattern
      !/^\d{3}\.\d{3}\.\d{3}\.\d{3}$/.test(v)
    ); // field codes
  }

  function prevVal(idx, skip = 0) {
    let skipped = 0;
    for (let j = idx - 1; j >= 0; j--) {
      if (isValue(stringTable[j])) {
        if (skipped < skip) {
          skipped++;
          continue;
        }
        return stringTable[j];
      }
    }
    return "";
  }

  /** Only check the immediate next position (no deep scanning). */
  function nextValImmediate(idx) {
    if (idx + 1 < stringTable.length && isValue(stringTable[idx + 1])) {
      return stringTable[idx + 1];
    }
    return "";
  }

  function findVal(idx) {
    const pv = prevVal(idx, 0);
    const nv = nextValImmediate(idx);

    // If only one side has a value, use it
    if (pv && !nv) return pv;
    if (!pv && nv) return nv;

    // Both or neither: if the immediate previous neighbor is a value, use it
    if (idx >= 1 && isValue(stringTable[idx - 1])) return pv;

    // Otherwise (type signature or field code at prev), use forward
    return nv || pv || "";
  }

  const result = {};

  for (const [code, info] of Object.entries(FIELD_MAP)) {
    const idx = fieldIdx[code];
    if (idx === undefined) continue;

    // CvnDateDayMonthYearId is an object in the serialized payload, not a
    // string-table value. Reading an adjacent string here would pick up the
    // next field (000.010.000.240 in the current profile response).
    if (info.key === "fechaNacimiento") continue;

    if (info.multi) {
      result.primerApellido = prevVal(idx, 1);
      result.segundoApellido = prevVal(idx, 0);
      continue;
    }

    const val = findVal(idx);
    if (val !== "") result[info.key] = val;
  }

  // Response tokens are serialized in reverse object order. A populated
  // CvnDateDayMonthYearId appears after its field reference as:
  //   marker, year, Integer, marker, month, Integer, marker, day, Integer,
  //   marker, CvnDateDayMonthYearId
  // String-table references in the token stream are one-based.
  const dateFieldRef = fieldIdx["000.010.000.050"] + 1;
  const integerRef =
    stringTable.findIndex((s) =>
      s.startsWith("java.lang.Integer/"),
    ) + 1;
  const dateTypeRef =
    stringTable.findIndex((s) =>
      s.startsWith(
        "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/",
      ),
    ) + 1;

  if (dateFieldRef > 0 && integerRef > 0 && dateTypeRef > 0) {
    for (let i = 0; i <= payload.length - 12; i++) {
      if (
        payload[i] === dateFieldRef &&
        payload[i + 3] === integerRef &&
        payload[i + 6] === integerRef &&
        payload[i + 9] === integerRef &&
        payload[i + 11] === dateTypeRef
      ) {
        const year = payload[i + 2];
        const month = payload[i + 5];
        const day = payload[i + 8];
        if (
          Number.isInteger(year) &&
          year >= 1000 &&
          year <= 9999 &&
          Number.isInteger(month) &&
          month >= 1 &&
          month <= 12 &&
          Number.isInteger(day) &&
          day >= 1 &&
          day <= 31
        ) {
          result.fechaNacimiento = `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
          break;
        }
      }
    }
  }

  // Map sex codes
  if (result.sexo && SEX_MAP[result.sexo]) {
    result.sexo = SEX_MAP[result.sexo];
  }

  // ORCID: stored as part of CvnExternalPKBean, not a regular field code.
  // Find it by pattern: "0000-XXXX-XXXX-XXXX" in the string table.
  for (const s of stringTable) {
    if (typeof s === "string" && /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(s)) {
      result.orcid = s;
      break;
    }
  }

  // ResearcherID: pattern "X-XXXX-XXXX" if not already found
  if (!result.researcherId) {
    for (const s of stringTable) {
      if (typeof s === "string" && /^[A-Z]-\d{4}-\d{4}$/.test(s)) {
        result.researcherId = s;
        break;
      }
    }
  }

  return result;
}

// --- Publicaciones parser ---

// Field code → output key for the publications grid. The grid can serialize the
// columns in any order (it changed between CVN deployments), so the key token of
// every HashMap entry is decoded instead of relying on a positional order.
const PUBLICACION_LIST_FIELD_CODES = {
  "060.010.010.140": "fecha",
  "060.010.010.210": "nombrePublicacion",
  "060.010.010.550": "fuente",
  "060.010.010.010": "tipo",
  "060.010.010.030": "titulo",
};

// Objects GWT writes per row after the HashMap entries: the CVNRegistroGrid
// wrapper and its boxed Integer itemId. Needed to rebuild the object table that
// negative back-references point into.
const ROW_OBJECTS_AFTER_ENTRIES = 2;

/**
 * Find the object index of the first row's first key, which is the base of the
 * object table. Rows after the first reference the first row's key strings by
 * back-reference, so the first negative key token is that index.
 */
function findRowObjectBase(hmPositions, toks, stringType) {
  for (const pos of hmPositions) {
    if (toks[pos + 1] !== 5) continue;
    let p = pos + 2;
    for (let e = 0; e < 5; e++) {
      if (toks[p] === stringType) p++;
      const keyToken = toks[p++];
      if (typeof keyToken === "number" && keyToken < 0) return -keyToken;
      if (toks[p] === stringType) p++;
      p++; // value token
    }
  }
  return null;
}

/**
 * Parse a DataGridControlService.beansPorPagina response to extract
 * publication records from the GWT-RPC serialized data.
 *
 * The GWT-RPC response format is: //OK[serializedData, [stringTable], version, flags]
 *
 * KEY INSIGHT: The serialized token stream must be read in REVERSE order.
 * Each publication is a HashMap whose entries map a CVN field code to its value.
 *
 * Values can be:
 * - Direct string table references (positive integers)
 * - Backrefs to previously seen objects (negative integers)
 * - Empty strings (0)
 *
 * Backrefs are resolved by rebuilding the object table in serialization order;
 * only the very first row writes its strings explicitly, so without this every
 * repeated journal/type would come out empty.
 *
 * @param {string} body - Raw RPC response body
 * @returns {object[]} Array of { titulo, nombrePublicacion, tipo, fecha, fuente }
 */
export function parsePublicacionesResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  // Parse the response as a JSON array
  // Format: //OK[...tokens..., [stringTable], version, flags]
  // Remove "//OK" prefix (4 chars), keep the opening "["
  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);

  // CRITICAL: Read the token stream in REVERSE order
  const toks = [...payload].reverse();

  const typeToken = (prefix) =>
    stringTable.findIndex(
      (s) => typeof s === "string" && s.startsWith(prefix),
    ) + 1;
  const HASHMAP = typeToken("java.util.HashMap/");
  const STRING_TYPE = typeToken("java.lang.String/");

  // Find all HashMap markers
  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });

  // Rebuilt object table: object index → string value.
  const objects = new Map();
  const base = findRowObjectBase(hmPositions, toks, STRING_TYPE);
  let objectIndex = base === null ? null : base - 2; // first row's HashMap
  // Keys are serialized once, in the first row: remember their slot order so
  // later rows (whose keys are backrefs) can still be mapped to field names.
  const slotFieldNames = [];

  const publications = [];

  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 5) continue; // Each publication has exactly 5 fields

    const pub = {};
    let p = pos + 2;
    if (objectIndex !== null) objectIndex += 1; // the HashMap itself

    for (let e = 0; e < 5; e++) {
      if (toks[p] === STRING_TYPE) p++;
      const keyToken = toks[p++];
      if (keyToken > 0) {
        const code = stringTable[keyToken - 1];
        if (PUBLICACION_LIST_FIELD_CODES[code]) slotFieldNames[e] = code;
        if (objectIndex !== null) {
          objectIndex += 1;
          objects.set(objectIndex, code);
        }
      }
      const fieldName =
        PUBLICACION_LIST_FIELD_CODES[
          keyToken > 0 ? stringTable[keyToken - 1] : slotFieldNames[e]
        ];

      if (toks[p] === STRING_TYPE) {
        p++;
        const valRef = toks[p++];
        if (valRef > 0) {
          if (objectIndex !== null) {
            objectIndex += 1;
            objects.set(objectIndex, stringTable[valRef - 1]);
          }
          pub[fieldName] = stringTable[valRef - 1];
        } else {
          pub[fieldName] = "";
        }
      } else {
        const valToken = toks[p++];
        if (valToken < 0 && objectIndex !== null) {
          pub[fieldName] = objects.get(-valToken) ?? "";
        } else {
          pub[fieldName] = "";
        }
      }
    }

    if (objectIndex !== null) objectIndex += ROW_OBJECTS_AFTER_ENTRIES;

    // Extract the per-record item ID. In the reverse token stream, the item ID
    // is the integer token immediately BEFORE the HashMap marker (toks[pos-1]),
    // preceded by the Integer type marker (toks[pos-2]). This ID is needed to
    // fetch the full record via getResultadosForEditControl.
    const maybeId = toks[pos - 1];
    if (
      typeof maybeId === "number" &&
      Number.isInteger(maybeId) &&
      maybeId > 1000
    ) {
      pub.itemId = maybeId;
    }

    publications.push(pub);
  }

  return publications;
}

// --- Publicacion detail parser (getResultadosForEditControl) ---

/**
 * Parse an EditControlService.getResultadosForEditControl response to extract
 * the FULL details of a single publication: tipo, título, nombre, editorial,
 * volumen, páginas, fecha (year), DOI, authors (with firma + order), posición
 * de firma, nº total de autores, and grado de contribución.
 *
 * Unlike the list response (parsed in REVERSE), the detail data section is read
 * FORWARD. The response contains two sections per field code:
 *   1. A UI descriptor section (field code followed by "%" hint strings)
 *   2. A data section (field code followed by the SEP marker + value)
 *
 * Extraction rule (data section):
 *   - A field-code token P where payload[P+1] === SEP marks a data occurrence.
 *   - Value = payload[P+2]. If payload[P+3] === Double-class idx, the value is
 *     a RAW number (doubles are serialized inline, not as string-table refs);
 *     otherwise resolve payload[P+2] as a 1-based string-table reference.
 *
 * Authors (field 060.010.010.040): each author has two 040 tokens. The "firma"
 * occurrence satisfies payload[P+1]===SEP && payload[P+3]===Integer-class, and
 * yields signatureOrder=payload[P+2], firma=resolve(payload[P+4]). Authors are
 * sorted by signatureOrder to recover citation order.
 *
 * @param {string} body - Raw RPC response body (//OK[...])
 * @returns {object} Detail record, or null on parse failure
 */
export function parsePublicacionDetailResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return null;

  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);

  // Dynamic string-table index lookup (1-based) for a literal string.
  const idx1 = (literal) => {
    const i = stringTable.findIndex((s) => s === literal);
    return i >= 0 ? i + 1 : -1;
  };

  // Type markers — found dynamically since indices shift between responses.
  const SEP = idx1("rO0ABXcEAAAAAA=="); // base64 empty marker preceding each value
  const INTEGER_CLASS = idx1("java.lang.Integer/3438268394");
  const DOUBLE_CLASS = idx1("java.lang.Double/858496421");
  if (SEP < 0) return null;

  // Resolve a token: positive → string-table ref; else raw value (number/backref).
  const resolve = (t) => {
    if (t > 0) {
      const s = stringTable[t - 1];
      return typeof s === "string" ? s : t;
    }
    return t;
  };

  // Find DATA-section occurrences of a field code (those followed by SEP).
  const dataOccurrences = (code) => {
    const ci = idx1(code);
    if (ci < 0) return [];
    const out = [];
    payload.forEach((t, i) => {
      if (t === ci && payload[i + 1] === SEP) out.push(i);
    });
    return out;
  };

  // Extract a scalar field's value (first data occurrence). Doubles return raw.
  const scalar = (code) => {
    const occ = dataOccurrences(code);
    if (!occ.length) return null;
    const pos = occ[0];
    if (DOUBLE_CLASS > 0 && payload[pos + 3] === DOUBLE_CLASS) {
      return payload[pos + 2]; // raw double value (e.g. 3, 5)
    }
    return resolve(payload[pos + 2]);
  };

  // Nested grids may repeat the same field code in an empty template bean
  // before the populated row. Select the occurrence carrying a real Double
  // instead of accepting the template's zero/null placeholder.
  const nestedDouble = (code) => {
    const pos = dataOccurrences(code).find(
      (occurrence) =>
        DOUBLE_CLASS > 0 && payload[occurrence + 3] === DOUBLE_CLASS,
    );
    return pos == null ? null : payload[pos + 2];
  };

  const result = {};
  result.tipoCodigo = scalar("060.010.010.010");
  result.titulo = scalar("060.010.010.030");
  result.soporteCodigo = scalar("060.010.010.070");
  result.volumen = scalar("060.010.010.080");
  result.paginas = scalar("060.010.010.090");
  result.editorial = scalar("060.010.010.100");
  result.year = scalar("060.010.010.140"); // date year (int)
  result.nombrePublicacion = scalar("060.010.010.210");
  result.posicionFirma = scalar("060.010.010.050");
  result.numTotalAutores = scalar("060.010.010.380");
  result.gradoContribucion = scalar("060.010.010.060");
  result.issn = scalar("060.010.010.160");
  result.doi = scalar("060.010.010.400");

  // Less common publication fields. These used to be silently discarded by
  // --detail even though they are present in the edit-control response.
  result.tipoOtros = scalar("060.010.010.020");
  result.fuente = scalar("060.010.010.550");
  result.depositoLegal = scalar("060.010.010.170");
  result.coleccion = scalar("060.010.010.270");
  result.url = scalar("060.010.010.150");
  result.ciudadPublicacion = scalar("060.010.010.220");
  result.paisPublicacion = scalar("060.010.010.110");
  result.regionPublicacion = scalar("060.010.010.120");
  result.resenas = scalar("060.010.010.340");
  result.traducciones = scalar("060.010.010.350");
  result.resultadosRelevantes = scalar("060.010.010.290");

  // Nested "Indice de impacto" (JCR/SJR) data needs type-aware decoding:
  // doubles are inline values, category is a CvnTitleIdBean, and the Q1 flag
  // is serialized as a back-reference. Reuse the merge parser's decoder and
  // expose a small display-friendly object.
  const impactoData = extractImpactoData(
    payload,
    idx1,
    SEP,
    DOUBLE_CLASS,
    resolve,
  );
  if (impactoData) {
    const impactoFields = Object.fromEntries(
      impactoData.beans.map((bean) => [bean.field, bean.value]),
    );
    result.indiceImpacto = {
      indice: impactoFields["060.010.010.180"],
      fuente: impactoFields["060.010.010.190"],
      fuenteOtros: scalar("060.010.010.200"),
      categoria: impactoFields["060.010.010.240"],
      posicion: impactoFields["060.010.010.250"],
      numRevistas: impactoFields["060.010.010.260"],
      dentro25:
        impactoFields["060.010.010.330"] === undefined
          ? undefined
          : impactoFields["060.010.010.330"] === 1,
    };
    for (const key of Object.keys(result.indiceImpacto)) {
      if (result.indiceImpacto[key] == null) {
        delete result.indiceImpacto[key];
      }
    }
  }

  // Citas is another nested group, but its three values use the regular
  // scalar encodings (string/string/double).
  const citas = {
    numero: nestedDouble("060.010.010.310"),
    fuente: scalar("060.010.010.320"),
    fuenteOtros: scalar("060.010.010.370"),
  };
  for (const key of Object.keys(citas)) {
    if (citas[key] === null || citas[key] === undefined) delete citas[key];
  }
  if (Object.keys(citas).length) result.citas = citas;

  // Authors: collect firma occurrences, sort by signature order.
  if (INTEGER_CLASS > 0) {
    const a40 = idx1("060.010.010.040");
    const authors = [];
    if (a40 > 0) {
      payload.forEach((t, i) => {
        if (
          t === a40 &&
          payload[i + 1] === SEP &&
          payload[i + 3] === INTEGER_CLASS
        ) {
          authors.push({
            order: payload[i + 2],
            firma: resolve(payload[i + 4]),
          });
        }
      });
    }
    authors.sort((a, b) => a.order - b.order);
    result.autores = authors.map((a) => a.firma);
    result.autoresDetalle = authors;
  } else {
    result.autores = [];
    result.autoresDetalle = [];
  }

  // Build a firma list string ("Firma1; Firma2; ...")
  if (result.autores && result.autores.length) {
    result.autoresFirma = result.autores.join("; ");
  }

  // Clean up: drop nulls so output is tidy.
  for (const k of Object.keys(result)) {
    if (result[k] === null || result[k] === undefined) delete result[k];
  }

  return result;
}

/**
 * Parse an EditControlService detail response to extract EVERYTHING needed to
 * rebuild the publication's full persistirBeans for a direct-mode "Índice de
 * impacto" merge.
 *
 * Unlike parsePublicacionDetailResponse (which returns only display values),
 * this also extracts the per-bean cvnIds, the parent cvnId, and full author
 * detail (firstFamilyName + givenName + firma + order) needed to reconstruct
 * the exact bean graph.
 *
 * The cvnId pattern in the detail payload (read forward):
 *   payload[X]=cvnId, [X+1]=Integer, [X+2]=-2, [X+3]=fieldCode, [X+4]=SEP, [X+5]=value
 * i.e. the cvnId sits 3 tokens BEFORE a field code's data occurrence.
 *
 * @param {string} body - Raw detail response body (//OK[...])
 * @returns {object|null} Merge-ready detail record
 */
export function parsePublicacionDetailForMerge(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return null;

  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);

  const idx1 = (literal) => {
    const i = stringTable.findIndex((s) => s === literal);
    return i >= 0 ? i + 1 : -1;
  };
  const SEP = idx1("rO0ABXcEAAAAAA==");
  const INT = idx1("java.lang.Integer/3438268394");
  const DOUBLE = idx1("java.lang.Double/858496421");
  const BOOLEAN = idx1("java.lang.Boolean/476441737");
  if (SEP < 0 || INT < 0) return null;

  const resolve = (t) => {
    if (t > 0 && typeof stringTable[t - 1] === "string") return stringTable[t - 1];
    return t;
  };

  // Find the first DATA occurrence of a field code (fieldCode followed by SEP),
  // and return { cvnId, value } using the cvnId-3-back pattern.
  const fieldInfo = (code) => {
    const ci = idx1(code);
    if (ci < 0) return null;
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] !== ci || payload[i + 1] !== SEP) continue;
      // cvnId is at i-3 (pattern: cvnId, INT, -2, fieldCode, SEP, value).
      const cvnIdToken = payload[i - 3];
      const cvnId =
        Number.isInteger(cvnIdToken) && cvnIdToken > 1000 ? cvnIdToken : null;
      // Value: doubles and booleans are raw numbers (payload[i+2] raw), else
      // a string-table reference.
      let value = payload[i + 2];
      if (BOOLEAN > 0 && payload[i + 3] === BOOLEAN) {
        // The read graph can encode false as the shared-object back-reference
        // -6 instead of a literal zero.
        value = value === 1 ? 1 : 0;
      }
      if (
        !(DOUBLE > 0 && payload[i + 3] === DOUBLE) &&
        !(BOOLEAN > 0 && payload[i + 3] === BOOLEAN)
      ) {
        value = resolve(value);
      }
      return { cvnId, value, idx: i };
    }
    return null;
  };

  // Repeated scalar-like fields (notably ISBN/ISSN) occur more than once in
  // the bean graph. Keep every persisted value so a direct merge does not
  // collapse a multi-valued identifier field to its first entry.
  const fieldInfos = (code) => {
    const ci = idx1(code);
    if (ci < 0) return [];
    const infos = [];
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] !== ci || payload[i + 1] !== SEP) continue;
      const cvnIdToken = payload[i - 3];
      const value = resolve(payload[i + 2]);
      if (typeof value !== "string" || !value) continue;
      infos.push({
        cvnId:
          Number.isInteger(cvnIdToken) && cvnIdToken > 1000
            ? cvnIdToken
            : null,
        value,
        idx: i,
      });
    }
    return infos;
  };

  // Scalar fields (with cvnIds in the write payload).
  const grado = fieldInfo("060.010.010.060");
  const volumen = fieldInfo("060.010.010.080");
  const paginas = fieldInfo("060.010.010.090");
  const posicionFirma = fieldInfo("060.010.010.050");
  const nombrePublicacion = fieldInfo("060.010.010.210");
  const soporte = fieldInfo("060.010.010.070");
  const editorial = fieldInfo("060.010.010.100");
  const numTotal = fieldInfo("060.010.010.380");
  const titulo = fieldInfo("060.010.010.030");
  const tipo = fieldInfo("060.010.010.010");
  // Fecha (140) — present but carries NO cvnId in the write payload.
  const fecha = fieldInfo("060.010.010.140");
  const issnInfos = fieldInfos("060.010.010.160");
  const issnInfo = issnInfos[0] || null;
  const resultadosRelevantes = fieldInfo("060.010.010.290");
  const resenas = fieldInfo("060.010.010.340");
  const publicacionRelevante = fieldInfo("060.010.010.300");
  const autorCorrespondencia = fieldInfo("060.010.010.390");

  // Publication dates can be year-only, month/year, or day/month/year. The
  // concrete bean type appears after the numeric components in the detail
  // stream; retain it so the merge builder can reproduce the same precision.
  let publicationDate = null;
  if (fecha) {
    const base = fecha.idx;
    const candidates = [5, 8, 11]
      .map((offset) => ({ offset, type: resolve(payload[base + offset]) }))
      .filter(({ type }) =>
        typeof type === "string" && /CvnDate.*YearId\//.test(type),
      );
    const dateType = candidates[0];
    publicationDate = {
      year: Number(fecha.value) || null,
      month: null,
      day: null,
      type: dateType?.type || null,
    };
    if (dateType?.type.includes("DateMonthYearId")) {
      publicationDate.month = Number(payload[base + 5]) || null;
    } else if (dateType?.type.includes("DateDayMonthYearId")) {
      publicationDate.month = Number(payload[base + 5]) || null;
      publicationDate.day = Number(payload[base + 8]) || null;
    }
  }

  // Authors: pair the firma-occurrence and name-occurrence per author.
  // firma-occurrence: fieldCode(i), SEP, [beanType], INT, firma, givenName
  //   — detected by payload[i+3]===INT (the existing display parser uses this).
  // name-occurrence:  fieldCode(j), SEP, ""(2nd family), firstFamilyName
  //   — payload[i+3] is NOT INT (it's the firstFamilyName string ref).
  const a40 = idx1("060.010.010.040");
  const firmas = []; // { idx, firma, givenName }
  const names = []; // { idx, firstFamilyName, secondFamilyName }
  if (a40 > 0) {
    payload.forEach((t, i) => {
      if (t !== a40 || payload[i + 1] !== SEP) return;
      if (payload[i + 3] === INT) {
        // firma-occurrence: firma=payload[i+4], givenName=payload[i+5]
        firmas.push({
          idx: i,
          order:
            Number.isInteger(payload[i + 2]) && payload[i + 2] > 0
              ? payload[i + 2]
              : null,
          firma: resolve(payload[i + 4]),
          givenName: resolve(payload[i + 5]),
        });
      } else {
        // name-occurrence: secondFamilyName=payload[i+2],
        // firstFamilyName=payload[i+3].
        names.push({
          idx: i,
          secondFamilyName: resolve(payload[i + 2]),
          firstFamilyName: resolve(payload[i + 3]),
        });
      }
    });
  }
  // Pair author components in traversal order, but retain the explicit
  // signature order stored by CVN. The traversal order is an implementation
  // detail and frequently differs from the visible/citation order.
  firmas.sort((a, b) => a.idx - b.idx);
  names.sort((a, b) => a.idx - b.idx);
  const autores = firmas
    .map((f, k) => ({
      firstFamilyName: names[k]?.firstFamilyName ?? "",
      secondFamilyName: names[k]?.secondFamilyName ?? "",
      givenName: f.givenName ?? "",
      firma: f.firma ?? "",
      order: f.order ?? k + 1,
    }))
    .sort((a, b) => a.order - b.order);

  // DOI identifier (field 400) — value is the DOI string.
  const doiInfo = fieldInfo("060.010.010.400");
  // The DOI bean stores: tipoCode ("040") then the value. The first data
  // occurrence's value may be the tipoCode; the DOI value follows. We resolve
  // the most DOI-like string near the field code.
  let doi = null;
  if (doiInfo) {
    const v = String(doiInfo.value);
    doi = /^10\./.test(v) ? v : null;
    if (!doi) {
      // Scan forward a few tokens for a 10.x string.
      for (let j = doiInfo.idx + 2; j < doiInfo.idx + 8 && j < payload.length; j++) {
        const r = resolve(payload[j]);
        if (typeof r === "string" && /^10\./.test(r)) {
          doi = r;
          break;
        }
      }
    }
  }

  // parentCvnId: the small integer immediately AFTER the section code + SEP.
  const sectionCi = idx1("060.010.010.000");
  let parentCvnId = null;
  if (sectionCi > 0) {
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] === sectionCi && payload[i + 1] === SEP) {
        const cand = payload[i + 2];
        if (Number.isInteger(cand) && cand > 1000 && cand < 10000000) {
          parentCvnId = cand;
          break;
        }
      }
    }
  }

  // Extract existing "Índice de impacto" data (if present) so the merge builder
  // can preserve it when adding Citas (persistirBeans re-saves the whole record).
  const impacto = extractImpactoData(payload, idx1, SEP, DOUBLE, resolve);

  return {
    tipoCodigo: tipo?.value ?? null,
    tipoCvnId: tipo?.cvnId ?? null,
    titulo: titulo?.value ?? null,
    tituloCvnId: titulo?.cvnId ?? null,
    soporteCodigo: soporte?.value ?? null,
    soporteCvnId: soporte?.cvnId ?? null,
    volumen: volumen?.value ?? null,
    volumenCvnId: volumen?.cvnId ?? null,
    pageStart: paginas?.value ?? null,
    paginasCvnId: paginas?.cvnId ?? null,
    posicionFirma: posicionFirma?.value ?? null,
    posicionFirmaCvnId: posicionFirma?.cvnId ?? null,
    nombrePublicacion: nombrePublicacion?.value ?? null,
    nombreCvnId: nombrePublicacion?.cvnId ?? null,
    editorial: editorial?.value ?? null,
    editorialCvnId: editorial?.cvnId ?? null,
    numTotalAutores: numTotal?.value ?? null,
    numTotalCvnId: numTotal?.cvnId ?? null,
    gradoCodigo: grado?.value ?? null,
    gradoCvnId: grado?.cvnId ?? null,
    year: publicationDate?.year ?? fecha?.value ?? null,
    publicationDate,
    resultadosRelevantes: resultadosRelevantes?.value ?? null,
    resultadosRelevantesCvnId: resultadosRelevantes?.cvnId ?? null,
    resenas: resenas?.value ?? null,
    resenasCvnId: resenas?.cvnId ?? null,
    publicacionRelevante:
      publicacionRelevante == null || ![0, 1].includes(publicacionRelevante.value)
        ? null
        : publicacionRelevante.value,
    publicacionRelevanteCvnId: publicacionRelevante?.cvnId ?? null,
    autorCorrespondencia:
      autorCorrespondencia == null || ![0, 1].includes(autorCorrespondencia.value)
        ? null
        : autorCorrespondencia.value,
    autorCorrespondenciaCvnId: autorCorrespondencia?.cvnId ?? null,
    autores,
    issn: issnInfo?.value ?? null,
    issnCvnId: issnInfo?.cvnId ?? null,
    issns: issnInfos.map(({ value, cvnId }) => ({ value, cvnId })),
    doi,
    parentCvnId,
    impacto, // existing Índice de impacto data (or null if none)
  };
}

/**
 * Extract existing Índice de impacto data from a detail payload (if present).
 * Returns null if the publication has no impacto data.
 *
 * Extracts an ordered bean list in the server's data-section order, each with
 * its field code, bean type, value, and cvnId. The builder
 * (buildPersistirCitasPayload) re-serializes these as the 3-copy persisted
 * impacto block. Also extracts the containerCvnId (the sub-collection's id).
 *
 * Read-side pattern (detail response): each bean appears twice — a null copy
 * (separator -2) and a value copy (separator -45). We pick the value copy and
 * read cvnId from 3 tokens before the field code:
 *   payload[i-3]=cvnId, [i-2]=Integer, [i-1]=-45, [i]=fieldCode, [i+1]=SEP, [i+2]=value
 */
function extractImpactoData(payload, idx1, SEP, DOUBLE, resolve) {
  const IMPACTO_CODES = [
    "060.010.010.180",
    "060.010.010.190",
    "060.010.010.240",
    "060.010.010.250",
    "060.010.010.260",
    "060.010.010.330",
  ];

  // Bean type inference from the value context near each field code.
  // CvnDoubleId: value is preceded by the Double class marker.
  // CvnBooleanId: value is preceded by the Boolean class marker.
  // CvnTitleIdBean: has an extra null between SEP and value (the "0" slot).
  // CvnStringId: value is a direct string ref after SEP.
  const beans = [];
  for (const code of IMPACTO_CODES) {
    const ci = idx1(code);
    if (ci < 0) continue;
    // Find the value copy: fieldCode followed by SEP, with a non-null value.
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] !== ci || payload[i + 1] !== SEP) continue;
      // Distinguish UI-descriptor occurrences from data occurrences:
      // data occurrences have a cvnId (large int) at i-3.
      const cvnId = payload[i - 3];
      if (!Number.isInteger(cvnId) || cvnId < 1000) continue;

      // Determine type + value from the tokens after the field code.
      // Pattern variants:
      //   CvnStringId:  fieldCode, SEP, <strRef>, SEP, ...
      //   CvnDoubleId:  fieldCode, SEP, SEP, Double, <rawNum>, ...  (value is raw)
      //   Actually from probe: fieldCode, SEP, value, [SEP/typeMarker], ...
      // The double value is a raw number; string value is a ref.
      let type, value;
      const tok2 = payload[i + 2];
      if (DOUBLE > 0 && payload[i + 3] === DOUBLE) {
        type = "CvnDoubleId";
        value = tok2; // raw number
      } else if (payload[i + 3] === SEP) {
        // Could be CvnTitleIdBean (has null slot) or CvnStringId.
        // CvnTitleIdBean: fieldCode, SEP, SEP(=0/null slot), <strRef>, SEP, ...
        // Check if i+2 is 0/SEP (null slot) and real value is at i+3
        type = "CvnStringId";
        value = resolve(tok2);
      } else {
        type = "CvnStringId";
        value = resolve(tok2);
      }

      // Skip null values (the -2 copy has value 0/null).
      if (value === 0 || value === null || value === "" || value === undefined) {
        continue;
      }

      // dentro25 (330) is a CvnBooleanId: value 0=No, 1=Sí.
      if (code === "060.010.010.330") {
        type = "CvnBooleanId";
      }
      // categoria (240) is a CvnTitleIdBean.
      if (code === "060.010.010.240") {
        type = "CvnTitleIdBean";
      }

      beans.push({ field: code, type, value, cvnId, idx: i });
      break; // first value-copy per field code
    }
  }

  if (!beans.length) return null;

  // Sort by payload position to recover the server's data-section order,
  // then REVERSE to match the write-side order (read=[180,260,330,240,250,190]
  // → reversed=[190,250,240,330,260,180], which is what the builder must emit).
  beans.sort((a, b) => a.idx - b.idx);
  beans.reverse();

  // Fix dentro25 (330): the read side encodes the boolean as a back-ref (-6),
  // not a literal 0/1. Infer from the índice de impacto quartile: Q1 → Sí (1),
  // anything else → No (0). This matches how formatIndiceImpacto appends the
  // quartile and how addImpactoDirect sets it.
  const indiceBean = beans.find((b) => b.field === "060.010.010.180");
  const dentroBean = beans.find((b) => b.field === "060.010.010.330");
  if (dentroBean && indiceBean) {
    const q = String(indiceBean.value).match(/\(Q([1-4])\)/i);
    dentroBean.value = q && q[1] === "1" ? 1 : 0;
  }

  // Extract containerCvnId: the id of the impacto sub-collection container.
  // Search the region BEFORE the first impacto bean (in original read order =
  // after reversal, that's the last bean in our array) for a large integer
  // that isn't one of the per-bean cvnIds and is preceded by the Integer class.
  const beanCvnIds = new Set(beans.map((b) => b.cvnId));
  let containerCvnId = null;
  // Search backwards from the earliest bean idx (pre-reversal = first in read).
  const earliestIdx = Math.min(...beans.map((b) => b.idx));
  for (let i = earliestIdx - 1; i >= Math.max(0, earliestIdx - 40); i--) {
    if (
      Number.isInteger(payload[i]) &&
      payload[i] > 100000000 &&
      !beanCvnIds.has(payload[i]) &&
      payload[i - 1] === idx1("java.lang.Integer/3438268394")
    ) {
      containerCvnId = payload[i];
      break;
    }
  }
  // Fallback: scan forward from the latest bean idx.
  if (!containerCvnId) {
    const latestIdx = Math.max(...beans.map((b) => b.idx));
    for (let i = latestIdx + 2; i < Math.min(payload.length, latestIdx + 40); i++) {
      if (
        Number.isInteger(payload[i]) &&
        payload[i] > 100000000 &&
        !beanCvnIds.has(payload[i])
      ) {
        containerCvnId = payload[i];
        break;
      }
    }
  }

  return { containerCvnId, beans };
}

// --- Congresos parser ---

/**
 * Parse a DataGridControlService.beansPorPagina response for congresos.
 *
 * Section code: 060.010.020.000 ("Trabajos presentados en congresos...")
 *
 * Unlike publicaciones, the HashMap and String type tokens are at different
 * string table positions, so we find them dynamically. Each HashMap has 4 entries
 * (not 5) in this order (reverse token stream):
 *   1. nombreCongreso
 *   2. entidadOrganizadora
 *   3. titulo
 *   4. fecha
 *
 * @param {string} body - Raw RPC response body
 * @returns {object[]} Array of { titulo, nombreCongreso, entidadOrganizadora, fecha }
 */
export function parseCongresosResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  const toks = [...payload].reverse();

  // Find type tokens DYNAMICALLY (different from publicaciones!)
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  const HASHMAP = hashMapIdx + 1;
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  const STRING_TYPE = stringIdx + 1;

  // Field order (reverse token stream, from first HashMap analysis)
  const FIELD_ORDER = [
    "nombreCongreso",
    "entidadOrganizadora",
    "titulo",
    "fecha",
  ];

  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });

  const congresos = [];

  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 4) continue; // Each congreso has exactly 4 fields

    const cong = {};
    let p = pos + 2;

    for (let e = 0; e < 4; e++) {
      const fieldName = FIELD_ORDER[e];

      // Skip key (backref or direct ref)
      const keyToken = toks[p++];
      if (keyToken === STRING_TYPE) p++;

      // Read value
      const valToken = toks[p++];
      let val;
      if (valToken === STRING_TYPE) {
        const valRef = toks[p++];
        val = valRef > 0 ? stringTable[valRef - 1] : valRef === 0 ? "" : "";
      } else if (valToken < 0) {
        val = ""; // unresolved backref
      } else if (valToken === 0) {
        val = "";
      }

      cong[fieldName] = val;
    }

    congresos.push(cong);
  }

  return congresos;
}

// --- Divulgación parser ---

/**
 * Parse a DataGridControlService.beansPorPagina response for divulgacion.
 *
 * Section code: 060.010.040.000 ("Actividades de divulgación")
 *
 * Like congresos, we find HashMap and String type tokens dynamically.
 * Each HashMap has 4 entries in this order (reverse token stream):
 *   1. fecha
 *   2. nombreEvento
 *   3. entidadOrganizadora
 *   4. titulo
 *
 * @param {string} body - Raw RPC response body
 * @returns {object[]} Array of { titulo, nombreEvento, entidadOrganizadora, fecha }
 */
export function parseDivulgacionResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  const toks = [...payload].reverse();

  // Find type tokens dynamically
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  const HASHMAP = hashMapIdx + 1;
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  const STRING_TYPE = stringIdx + 1;

  // Field order (reverse token stream, from first HashMap analysis)
  // Entry order (closest to HashMap marker first):
  //   1. 060.010.040.010 → titulo
  //   2. 060.010.040.090 → entidadOrganizadora
  //   3. 060.010.040.080 → nombreEvento
  //   4. 060.010.040.170 → fecha
  const FIELD_ORDER = [
    "titulo",
    "entidadOrganizadora",
    "nombreEvento",
    "fecha",
  ];

  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });

  const divulgaciones = [];

  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 4) continue;

    const div = {};
    let p = pos + 2;

    for (let e = 0; e < 4; e++) {
      const fieldName = FIELD_ORDER[e];

      // Skip key (backref or direct ref)
      const keyToken = toks[p++];
      if (keyToken === STRING_TYPE) p++;

      // Read value
      const valToken = toks[p++];
      let val;
      if (valToken === STRING_TYPE) {
        const valRef = toks[p++];
        val = valRef > 0 ? stringTable[valRef - 1] : valRef === 0 ? "" : "";
      } else if (valToken < 0) {
        val = "";
      } else if (valToken === 0) {
        val = "";
      }

      div[fieldName] = val;
    }

    divulgaciones.push(div);
  }

  return divulgaciones;
}

// --- Situación profesional parser ---

/**
 * Parse either professional-situation DataGrid response:
 *   010.010.000.000 — current professional situation
 *   010.020.000.000 — previous positions and activities
 *
 * Both grids expose the same three summary fields: employer, professional
 * category, and start date. Their serialization order differs, so field codes
 * are decoded instead of relying on column position.
 *
 * @param {string} body - Raw RPC response body
 * @returns {object[]} Array of structured professional-situation rows
 */
export function parseSituacionProfesionalResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  let arr;
  try {
    arr = JSON.parse(data.slice(4));
  } catch {
    return [];
  }

  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  if (!Array.isArray(stringTable)) return [];

  const toks = [...payload].reverse();
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  if (hashMapIdx < 0 || stringIdx < 0) return [];

  const HASHMAP = hashMapIdx + 1;
  const STRING_TYPE = stringIdx + 1;
  const FIELD_COUNT = 3;
  const fieldFromCode = (code) => {
    if (/^010\.0[12]0\.000\.020$/.test(code)) return "entidadEmpleadora";
    if (/^010\.0[12]0\.000\.170$/.test(code)) return "categoriaProfesional";
    if (/^010\.0[12]0\.000\.180$/.test(code)) return "fechaInicio";
    return null;
  };
  const rows = [];
  const fieldNamesByEntry = [];

  for (let pos = 0; pos < toks.length; pos++) {
    if (toks[pos] !== HASHMAP || toks[pos + 1] !== FIELD_COUNT) continue;

    const row = {};
    let p = pos + 2;
    let valid = true;

    for (let entry = 0; entry < FIELD_COUNT; entry++) {
      if (p >= toks.length) {
        valid = false;
        break;
      }

      const keyToken = toks[p++];
      let keyCode = null;
      if (keyToken === STRING_TYPE) {
        const keyRef = toks[p++];
        keyCode = keyRef > 0 ? stringTable[keyRef - 1] : null;
      } else if (keyToken > 0) {
        keyCode = stringTable[keyToken - 1];
      }
      const fieldName = fieldFromCode(keyCode) || fieldNamesByEntry[entry];
      if (!fieldName) {
        valid = false;
        break;
      }
      fieldNamesByEntry[entry] = fieldName;

      const valueToken = toks[p++];
      let value = "";
      if (valueToken === STRING_TYPE) {
        const valueRef = toks[p++];
        if (valueRef > 0 && typeof stringTable[valueRef - 1] === "string") {
          value = stringTable[valueRef - 1];
        }
      }
      // Zero and negative tokens are null/shared-object backrefs. Current CVN
      // responses use them for repeated keys, while populated values are sent
      // as direct String references.
      row[fieldName] = value;
    }

    if (!valid) continue;

    const maybeId = toks[pos - 1];
    if (Number.isInteger(maybeId) && maybeId > 1000) row.itemId = maybeId;
    rows.push(row);
  }

  return rows;
}

// --- Formación parser ---

const FORMACION_GRID_SCHEMAS = {
  "020.010.010.000": {
    fields: {
      "020.010.010.030": "nombreTitulo",
      "020.010.010.090": "entidadTitulacion",
      "020.010.010.130": "fechaTitulacion",
    },
  },
  "020.010.020.000": {
    fields: {
      "020.010.020.010": "programaDoctorado",
      "020.010.020.100": "entidadTitulacion",
      "020.010.020.140": "fechaTitulacion",
    },
  },
  "020.060.000.000": {
    fields: {
      "020.060.000.010": "idioma",
      "020.060.000.120": "comprensionAuditiva",
      "020.060.000.130": "comprensionLectura",
      "020.060.000.140": "interaccionOral",
      "020.060.000.150": "expresionOral",
      "020.060.000.160": "expresionEscrita",
    },
    propagateRepeatedValues: true,
  },
  "020.050.000.000": {
    fields: {
      "020.050.000.010": "titulo",
      "020.050.000.070": "entidadOrganizadora",
      "020.050.000.120": "fechaFinalizacion",
    },
  },
};

/**
 * Parse one of the supported education/training DataGrid responses.
 * Field codes are used because CVN changes serialization order by section and
 * uses negative object back-references for repeated language levels.
 *
 * @param {string} body - Raw RPC response body
 * @param {string} section - CVN section code
 * @returns {object[]} Structured rows, including empty persisted rows
 */
export function parseFormacionResponse(body, section) {
  const schema = FORMACION_GRID_SCHEMAS[section];
  if (!schema) return [];

  return parseSchemaDataGridResponse(body, schema);
}

function parseSchemaDataGridResponse(body, schema) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  let arr;
  try {
    arr = JSON.parse(data.slice(4));
  } catch {
    return [];
  }

  const stringTable = arr.at(-3);
  if (!Array.isArray(stringTable)) return [];
  const toks = arr.slice(0, -3).reverse();
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  if (hashMapIdx < 0 || stringIdx < 0) return [];

  const HASHMAP = hashMapIdx + 1;
  const STRING_TYPE = stringIdx + 1;
  const fieldCount = Object.keys(schema.fields).length;
  const fieldNamesByEntry = [];
  const valueBackrefs = new Map();
  const lastValueByField = new Map();
  const rows = [];

  for (let pos = 0; pos < toks.length; pos++) {
    if (toks[pos] !== HASHMAP || toks[pos + 1] !== fieldCount) continue;

    const row = Object.fromEntries(
      Object.values(schema.fields).map((field) => [field, ""]),
    );
    let p = pos + 2;
    let valid = true;
    let lastDirectValue;

    for (let entry = 0; entry < fieldCount; entry++) {
      if (p >= toks.length) {
        valid = false;
        break;
      }

      const keyToken = toks[p++];
      let keyCode = null;
      if (keyToken === STRING_TYPE) {
        const keyRef = toks[p++];
        keyCode = keyRef > 0 ? stringTable[keyRef - 1] : null;
      } else if (keyToken > 0) {
        keyCode = stringTable[keyToken - 1];
      }
      const fieldName = schema.fields[keyCode] || fieldNamesByEntry[entry];
      if (!fieldName) {
        valid = false;
        break;
      }
      fieldNamesByEntry[entry] = fieldName;

      const valueToken = toks[p++];
      let value = "";
      if (valueToken === STRING_TYPE) {
        const valueRef = toks[p++];
        if (valueRef > 0 && typeof stringTable[valueRef - 1] === "string") {
          value = stringTable[valueRef - 1];
          lastDirectValue = value;
          lastValueByField.set(fieldName, value);
        }
      } else if (valueToken < 0) {
        if (valueBackrefs.has(valueToken)) {
          value = valueBackrefs.get(valueToken);
        } else if (
          schema.propagateRepeatedValues &&
          lastDirectValue !== undefined
        ) {
          value = lastDirectValue;
          valueBackrefs.set(valueToken, value);
        } else if (
          schema.propagateFields?.includes(fieldName) &&
          lastValueByField.has(fieldName)
        ) {
          value = lastValueByField.get(fieldName);
          valueBackrefs.set(valueToken, value);
        }
      }
      lastValueByField.set(fieldName, value);
      row[fieldName] = value;
    }

    if (!valid) continue;
    const maybeId = toks[pos - 1];
    if (Number.isInteger(maybeId) && maybeId > 1000) row.itemId = maybeId;
    rows.push(row);
  }

  return rows;
}

// --- Actividad docente parser ---

const DOCENTE_GRID_SCHEMAS = {
  "030.040.000.000": {
    fields: {
      "030.040.000.030": "tituloTrabajo",
      "030.040.000.080": "entidadRealizacion",
      "030.040.000.140": "fechaDefensa",
    },
    propagateFields: ["entidadRealizacion"],
  },
  "030.060.000.000": {
    fields: {
      "030.060.000.030": "nombreEvento",
      "030.060.000.080": "entidadOrganizadora",
      "030.060.000.150": "fechaImparticion",
    },
    propagateFields: ["entidadOrganizadora"],
  },
  "030.070.000.000": {
    fields: {
      "030.070.000.010": "nombreMaterial",
      "030.070.000.080": "tituloPublicacion",
      "030.070.000.150": "fechaPublicacion",
    },
  },
  "030.080.000.000": {
    fields: {
      "030.080.000.010": "tituloProyecto",
      "030.080.000.090": "entidadFinanciadora",
      "030.080.000.210": "fechaFinalizacion",
    },
  },
};

export function parseDocenteResponse(body, section) {
  const schema = DOCENTE_GRID_SCHEMAS[section];
  if (!schema) return [];
  return parseSchemaDataGridResponse(body, schema);
}

// --- Experiencia científica y tecnológica parser ---

const EXPERIENCIA_CIENTIFICA_GRID_SCHEMAS = {
  "050.020.010.000": {
    fields: {
      "050.020.010.010": "nombreProyecto",
      "050.020.010.100": "entidadRealizacion",
      "050.020.010.270": "fechaInicio",
    },
    propagateFields: ["entidadRealizacion"],
  },
  "050.020.020.000": {
    fields: {
      "050.020.020.010": "nombreProyecto",
      "050.020.020.120": "entidadesFinanciadoras",
      "050.020.020.180": "fechaInicio",
    },
    propagateFields: ["entidadesFinanciadoras"],
  },
};

export function parseExperienciaCientificaResponse(body, section) {
  const schema = EXPERIENCIA_CIENTIFICA_GRID_SCHEMAS[section];
  if (!schema) return [];
  return parseSchemaDataGridResponse(body, schema);
}

// --- Comités parser ---

/**
 * Parse a DataGridControlService.beansPorPagina response for comités.
 *
 * Section code: 060.020.010.000 ("Comités científicos, técnicos y/o asesores")
 *
 * Field codes identified from descriptors:
 *   060.020.010.010 → titulo ("Título del comité")
 *   060.020.010.080 → tipoEntidad ("Tipo de entidad, otros")
 *   060.020.010.090 → entidadAfiliacion ("Entidad de afiliación")
 *   060.020.010.060 → (related to entidad)
 *   060.020.010.160 → fechaFin ("Fecha de finalización")
 *
 * ⚠️ Field order is provisional (section has 0 records at time of writing).
 *    Adjust FIELD_ORDER once data is available by analyzing the first HashMap.
 *
 * @param {string} body - Raw RPC response body
 * @returns {object[]} Array of { titulo, entidadAfiliacion, tipoEntidad, fechaFin }
 */
export function parseComitesResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];

  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  const toks = [...payload].reverse();

  // Find type tokens dynamically
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  if (hashMapIdx < 0) return []; // No data rows
  const HASHMAP = hashMapIdx + 1;
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  const STRING_TYPE = stringIdx + 1;

  // ⚠️ Provisional order — adjust once data is available
  const FIELD_ORDER = [
    "titulo",
    "entidadAfiliacion",
    "tipoEntidad",
    "fechaFin",
  ];

  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });

  const comites = [];

  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 4) continue;

    const c = {};
    let p = pos + 2;

    for (let e = 0; e < 4; e++) {
      const fieldName = FIELD_ORDER[e];

      // Skip key
      const keyToken = toks[p++];
      if (keyToken === STRING_TYPE) p++;

      // Read value
      const valToken = toks[p++];
      let val;
      if (valToken === STRING_TYPE) {
        const valRef = toks[p++];
        val = valRef > 0 ? stringTable[valRef - 1] : valRef === 0 ? "" : "";
      } else if (valToken < 0) {
        val = "";
      } else if (valToken === 0) {
        val = "";
      }

      c[fieldName] = val;
    }

    comites.push(c);
  }

  return comites;
}

// --- Estancias parser ---

export function parseEstanciasResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];
  const arr = JSON.parse(data.slice(4));
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  const toks = [...payload].reverse();
  const hashMapIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  if (hashMapIdx < 0) return [];
  const HASHMAP = hashMapIdx + 1;
  const stringIdx = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
  );
  const STRING_TYPE = stringIdx + 1;
  const FIELD_ORDER = ["titulo", "entidadRealizacion", "objetivo", "fecha"];
  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });
  const estancias = [];
  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 4) continue;
    const r = {};
    let p = pos + 2;
    for (let e = 0; e < 4; e++) {
      const fn = FIELD_ORDER[e];
      const kt = toks[p++];
      if (kt === STRING_TYPE) p++;
      const vt = toks[p++];
      let val;
      if (vt === STRING_TYPE) {
        const vr = toks[p++];
        val = vr > 0 ? stringTable[vr - 1] : vr === 0 ? "" : "";
      } else if (vt < 0) val = "";
      else if (vt === 0) val = "";
      r[fn] = val;
    }
    estancias.push(r);
  }
  return estancias;
}

// --- Períodos parser ---

export function parsePeriodosResponse(body) {
  const rows = parseSchemaDataGridResponse(body, {
    fields: {
      "060.030.070.160": "titulo",
      "060.030.070.050": "entidad",
      "060.030.070.110": "fecha",
    },
    propagateFields: ["entidad"],
  });
  return rows.map((row) => ({ ...row, tipoEntidad: "" }));
}

// --- Shared rich-text HTML helpers (Indicadores generales + Otros méritos) ---

/**
 * Decode ALL HTML entities in a single left-to-right pass, so a literal
 * `&amp;#160;` (representing the text "&#160;") is NOT double-decoded.
 * Covers named (&amp; &lt; &gt; &quot; &apos; &nbsp;) + numeric (&#NNN; / &#xHH;).
 * @param {string} s
 * @returns {string}
 */
export function decodeHtmlEntities(s) {
  if (!s) return "";
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return s.replace(
    /&(amp|lt|gt|quot|apos|nbsp|#x([0-9a-fA-F]+)|#(\d+));/g,
    (m, name, hex, dec) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (dec) return String.fromCodePoint(parseInt(dec, 10));
      return named[name] ?? m;
    },
  );
}

/**
 * Convert rich-text HTML to plain text. Tags are stripped BEFORE entity
 * decoding so a literal `&lt;b&gt;` (text "<b>") survives as text rather than
 * being eaten as a tag. `<br>` and block-level closes become newlines.
 * @param {string} html - raw HTML
 * @returns {string}
 */
export function htmlToText(html) {
  if (!html) return "";
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeHtmlEntities(text)
    .replace(/\u00a0/g, " ") // nbsp char (from &#160;) → space
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Convert plain text to rich-text HTML (the inverse of htmlToText).
 * Each line becomes a `<br/>`, and HTML-significant characters are escaped.
 * @param {string} text
 * @returns {string}
 */
export function textToHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\r\n?|\n/g, "<br/>");
}

// --- Otros méritos parser (free-text, single record) ---

export function parseOtrosMeritosResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return null;
  const arr = JSON.parse(data.slice(4));
  const st = arr.at(-3);
  const toks = [...arr.slice(0, -3)].reverse();
  const hi = st.findIndex(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );
  if (hi < 0) return { texto: "", html: "" };
  const HM = hi + 1,
    ST =
      st.findIndex(
        (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
      ) + 1;
  const hms = [];
  toks.forEach((t, i) => {
    if (t === HM) hms.push(i);
  });
  if (!hms.length) return { texto: "", html: "" };
  const pos = hms[0],
    size = toks[pos + 1];
  if (size < 1) return { texto: "", html: "" };
  let p = pos + 2;
  const kt = toks[p++];
  if (kt === ST) p++; // skip key
  const vt = toks[p++];
  let raw = "";
  if (vt === ST) {
    const vr = toks[p];
    raw = vr > 0 ? String(st[vr - 1] || "") : "";
  } else if (vt > 0 && vt <= st.length) raw = String(st[vt - 1] || "");
  return { texto: htmlToText(raw), html: raw };
}

// --- Indicadores generales de calidad de la producción científica ---
// Section 060.010.060.000 — rich text textarea, single record.
// RPC method: EditControlService.getResultadosForRichTextControl.
// The response is read in REVERSE (like the beansPorPagina list), NOT forward
// like getResultadosForEditControl. Layout (reverse token stream):
//   ...|RICH_TYPE|SEP|contentRef|∅|SEP|fieldCode|...
// where RICH_TYPE points at the CvnRichTextId bean and the content string is
// the string-table ref two tokens after the RICH_TYPE data occurrence.

export function parseRichTextControlStateResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return null;
  const arr = JSON.parse(data.slice(4));
  const st = arr.at(-3);
  const payload = arr.slice(0, -3);

  // Dynamic string-table indices (1-based). Use .includes() because the full
  // entry is "es.fecyt.cvn.codes.idBeans.beans.CvnRichTextId/<hash>".
  const RICH_TYPE =
    st.findIndex((s) => typeof s === "string" && s.includes("CvnRichTextId/")) +
    1;
  const SEP =
    st.findIndex((s) => typeof s === "string" && s === "rO0ABXcEAAAAAA==") + 1;
  if (RICH_TYPE <= 0 || SEP <= 0) {
    return { texto: "", html: "", metadata: null };
  }

  // Read in reverse. A DATA occurrence is a RICH_TYPE token immediately
  // followed by SEP; the content string-table ref sits right after the SEP.
  const rev = [...payload].reverse();
  const i = rev.findIndex((t, j) => t === RICH_TYPE && rev[j + 1] === SEP);
  if (i < 0) return { texto: "", html: "", metadata: null };

  const contentRef = rev[i + 2];
  const html = contentRef > 0 ? String(st[contentRef - 1] || "") : "";
  const stringAt = (ref) =>
    Number.isInteger(ref) && ref > 0 ? String(st[ref - 1] || "") : "";
  const metadata = {
    richTextIdentifier: Number(rev[i + 8]),
    sessionId: Number(rev[i + 12]),
    itemIdentifier: Number(rev[i + 17]),
    fieldCode: stringAt(rev[i + 5]),
    sectionCode: stringAt(rev[i + 14]),
  };
  if (
    !Number.isInteger(metadata.richTextIdentifier) ||
    !Number.isInteger(metadata.sessionId) ||
    !Number.isInteger(metadata.itemIdentifier) ||
    !/^\d{3}(?:\.\d{3}){3}$/.test(metadata.fieldCode) ||
    !/^\d{3}(?:\.\d{3}){3}$/.test(metadata.sectionCode)
  ) {
    return { texto: htmlToText(html), html, metadata: null };
  }
  return { texto: htmlToText(html), html, metadata };
}

export function parseIndicadoresGeneralesResponse(body) {
  const result = parseRichTextControlStateResponse(body);
  if (!result) return null;
  return { texto: result.texto, html: result.html };
}

// --- Índice H (Producción científica, section 060.010.000.000) ---
// A DataGrid of H-Index rows. Each row has: valor (010, CvnDouble),
// fecha de aplicación (020, CvnDate MM/YYYY) and fuente (030, CvnString —
// the source label, e.g. "GOOGLE SCHOLAR"). Read with beansPorPagina, parsed
// in REVERSE like every list response.
//
// Field codes (verified live 2026-06-25):
//   060.010.000.010  Índice H, valor      (CvnDouble)
//   060.010.000.020  Índice H, fecha       (CvnDate, MM/YYYY)
//   060.010.000.030  Fuente de Indice H    (CvnString — literal label)
export function parseIndiceHResponse(body) {
  const { ok, data } = parseRpcResponse(body);
  if (!ok || !data) return [];
  const arr = JSON.parse(data.slice(4));
  const st = arr.at(-3);
  const payload = arr.slice(0, -3);

  const HM =
    st.findIndex(
      (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
    ) + 1;
  const ST =
    st.findIndex(
      (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
    ) + 1;
  const INT =
    st.findIndex(
      (s) => typeof s === "string" && s.startsWith("java.lang.Integer/"),
    ) + 1;
  if (HM <= 0 || ST <= 0 || INT <= 0) return [];

  const rev = [...payload].reverse();
  const resolve = (t) => (t > 0 && t <= st.length ? st[t - 1] : "");

  const rows = [];
  // GWT HashMap<String,Object> serializes entries as key-object + value-object.
  // Each object is either inline (ST-class marker + string-table ref → 2 tokens)
  // or a backreference/null (-N or 0 → 1 token). Field-code KEYS are inline the
  // first time they appear and backref'd (-N) in later rows; VALUES are almost
  // always inline (+N). We read entries by variable-length objects, collecting
  // values positionally, and map them to fields via the key order of the first
  // row that has inline keys (all rows share the same field order).
  let fieldOrder = null; // e.g. ["060.010.000.010", "060.010.000.030", "060.010.000.020"]

  for (let i = 0; i < rev.length; i++) {
    if (rev[i] !== HM) continue;
    // itemId = the raw integer two tokens before the HashMap marker.
    let itemId = null;
    if (rev[i - 2] === INT && Number.isInteger(rev[i - 1])) itemId = rev[i - 1];

    // Start after the HashMap marker + its row-container type token.
    let j = i + 1;
    if (rev[j] !== ST && !(Number.isInteger(rev[j]) && rev[j] < 0)) j++; // skip container

    const keys = [];
    const vals = [];
    let expectKey = true;
    while (j < rev.length && vals.length < 3) {
      const t = rev[j];
      if (t === ST) {
        // inline object: ST-class + string-table ref
        const obj = resolve(rev[j + 1]);
        if (expectKey) keys.push(obj);
        else vals.push(obj);
        j += 2;
      } else if (Number.isInteger(t) && t < 0) {
        // backref key/value — value unknown → "" (keys we don't need resolved)
        if (expectKey) keys.push("");
        else vals.push("");
        j += 1;
      } else {
        break; // type marker / next row boundary
      }
      expectKey = !expectKey;
    }

    // Learn the field order from the first row whose keys are inline field codes.
    if (!fieldOrder) {
      const fc = keys.filter((k) => /^\d{3}\.\d{3}\.\d{3}\.\d{3}$/.test(k));
      if (fc.length) fieldOrder = fc;
    }
    const order = fieldOrder || [
      "060.010.000.010",
      "060.010.000.030",
      "060.010.000.020",
    ];

    const fields = {};
    vals.forEach((v, idx) => {
      if (idx < order.length) fields[order[idx]] = v;
    });
    rows.push({
      itemId,
      valor: fields["060.010.000.010"] ?? "",
      fecha: fields["060.010.000.020"] ?? "",
      fuente: fields["060.010.000.030"] ?? "",
    });
  }
  return rows;
}

// --- RPC call ---

export async function rpcCall({
  cookie,
  serviceUrl,
  service,
  method,
  strongName,
  args = [],
  argTypes = [],
}) {
  const payload = buildRpcRequest({
    service,
    method,
    strongName,
    args,
    argTypes,
  });
  const filename = serviceUrl || service.split(".").pop() + ".rpc";
  const url = `${GWT.MODULE_BASE}${filename}`;

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": GWT.CONTENT_TYPE,
      "X-GWT-Module-Base": GWT.MODULE_BASE,
      "X-GWT-Permutation": GWT.PERMUTATION,
      Cookie: cookie,
      Referer: "https://editor.cvn.fecyt.es/editor/cvn.html?locale=spa",
    },
    body: payload,
  });

  const body = await resp.text();
  if (!resp.ok) return { ok: false, body, error: `HTTP ${resp.status}` };
  return { ok: true, body };
}
