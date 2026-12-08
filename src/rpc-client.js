/**
 * Direct GWT-RPC client for CVN editor operations.
 *
 * Uses exact GWT-RPC payload templates captured from real browser traffic.
 * Replaces Playwright (~2-3s) with direct HTTP calls (~200ms).
 */

import {
  parseProfileResponse,
  parsePublicacionesResponse,
  parsePublicacionDetailResponse,
  parsePublicacionDetailForMerge,
  parseCongresosResponse,
  parseDivulgacionResponse,
  parseSituacionProfesionalResponse,
  parseFormacionResponse,
  parseDocenteResponse,
  parseExperienciaCientificaResponse,
  parseComitesResponse,
  parseEstanciasResponse,
  parsePeriodosResponse,
  parseOtrosMeritosResponse,
  parseIndicadoresGeneralesResponse,
  parseRichTextControlStateResponse,
  htmlToText,
  parseIndiceHResponse,
  parseRpcResponse,
} from "./gwt-rpc.js";
import { GWT } from "./config.js";
import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { loadCookieCache } from "./auth.js";

function cookieHeader({ cvnNode, jsessionid, cookieHeader: completeHeader }) {
  if (completeHeader) return completeHeader;
  const cache = loadCookieCache();
  if (
    cache?.cookieHeader &&
    cache.cvnNode === cvnNode &&
    cache.jsessionid === (jsessionid || null)
  ) {
    return cache.cookieHeader;
  }
  let c = `CVN_NODE=${cvnNode}`;
  if (jsessionid) c += `; JSESSIONID=${jsessionid}`;
  return c;
}

async function gwtFetch(serviceUrl, cookie, payload) {
  const resp = await fetch(`${GWT.MODULE_BASE}${serviceUrl}`, {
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
  return {
    ok: resp.ok,
    status: resp.status,
    body: await resp.text(),
    headers: Object.fromEntries(resp.headers.entries()),
  };
}

// Exact payload templates from captured browser traffic

const GET_ROL = `7|0|4|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.LoginService}|${GWT.SERVICES.LoginService}|getRol|1|2|3|4|0|`;

function getProfilePayload(lang = "spa", section = "000.010.000.000") {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.EditControlService}|${GWT.SERVICES.EditControlService}|getResultadosForIdentifyControl|java.lang.String/2004016611|java.lang.Boolean/476441737|${lang}|${section}|1|2|3|4|3|5|5|6|7|8|6|1|`;
}

// --- Public API ---

export async function checkLogin({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { ok, body } = await gwtFetch("LoginService.rpc", cookie, GET_ROL);
  if (!ok) return { loggedIn: false };

  const parsed = parseRpcResponse(body);
  if (parsed.ok && parsed.stringTable.length > 0) {
    const role = parsed.stringTable.find(
      (s) => typeof s === "string" && s.includes("MessagesAuthenticationType"),
    );
    return { loggedIn: true, role: role || "unknown" };
  }
  return { loggedIn: true };
}

/** Quietly verify that a cookie pair can access both login and editor RPCs. */
export async function validateCvnSession(session) {
  const cookie = cookieHeader(session);
  const login = await gwtFetch("LoginService.rpc", cookie, GET_ROL);
  if (!login.ok) {
    return validationResult(false, "login", login);
  }
  const editor = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getProfilePayload(),
  );
  return validationResult(editor.ok, "editor", editor);
}

function validationResult(valid, stage, response) {
  return {
    valid,
    stage,
    status: response.status,
    bodyPreview: response.body?.slice(0, 1000) || "",
    responseHeaders: response.headers || {},
  };
}

export async function getProfile({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const { ok, status, body } = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getProfilePayload(),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\n` +
          `Run: node src/cli.js --auth && node src/cli.js --profile --direct`,
      );
    } else {
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return null;
  }

  const data = parseProfileResponse(body);
  if (!data || Object.keys(data).length === 0) {
    console.error("Failed to parse profile data from RPC response.");
    return null;
  }

  return data;
}

// --- Publicaciones ---

function getPublicacionesPayload(lang = "spa", section = "060.010.010.000") {
  // Page size -1 means "all pages" (returns all publications at once)
  // Page size 5 would only return the first 5 publications
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getPublicaciones({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getPublicacionesPayload(),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --publicaciones --direct`,
      );
    } else {
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return null;
  }

  const data = parsePublicacionesResponse(body);
  if (!data || data.length === 0) {
    console.error("Failed to parse publications from RPC response.");
    return null;
  }

  return data;
}

// --- Publicacion detail (getResultadosForEditControl) ---

/**
 * Build the GWT-RPC payload for EditControlService.getResultadosForEditControl.
 *
 * Captured from browser traffic when opening an existing publication's edit
 * form. The structure mirrors getProfilePayload but:
 *   - method = getResultadosForEditControl (vs getResultadosForIdentifyControl)
 *   - param 2 type = java.lang.Integer (vs Boolean)
 *   - the LAST value is the publication's item ID (the per-record identifier
 *     extracted from the beansPorPagina list response), not a boolean flag.
 *
 * @param {number|string} itemId - The publication's item ID from the list response
 * @param {string} [lang="spa"]
 * @param {string} [section="060.010.010.000"]
 * @returns {string} GWT-RPC payload string
 */
function getPublicacionDetailPayload(
  itemId,
  lang = "spa",
  section = "060.010.010.000",
) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.EditControlService}|${GWT.SERVICES.EditControlService}|getResultadosForEditControl|java.lang.String/2004016611|java.lang.Integer/3438268394|${lang}|${section}|1|2|3|4|3|5|5|6|7|8|6|${itemId}|`;
}

/**
 * Fetch the FULL details of a single publication via EditControlService.
 *
 * Returns: tipoCodigo, titulo, soporteCodigo, volumen, paginas, editorial,
 * year, nombrePublicacion, posicionFirma, numTotalAutores, gradoContribucion,
 * doi, autores (sorted firma list), autoresFirma (joined string).
 *
 * @param {{cvnNode:string, jsessionid:string}} session
 * @param {number|string} itemId - The publication's item ID
 * @returns {Promise<object|null>} Detail record, or null on failure
 */
export async function getPublicacionDetail({ cvnNode, jsessionid }, itemId) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { ok, status, body } = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getPublicacionDetailPayload(itemId),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --publicaciones --direct`,
      );
    } else {
      console.error(
        `Detail RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`,
      );
    }
    return null;
  }

  const data = parsePublicacionDetailResponse(body);
  if (!data || Object.keys(data).length === 0) {
    console.error("Failed to parse publication detail from RPC response.");
    return null;
  }

  return data;
}

/**
 * Enrich a list of publications with full details (one detail RPC each).
 *
 * The detail calls are independent, so they are fired with limited concurrency
 * to avoid hammering the server. Each publication's itemId (from the list
 * response) is required; publications without an itemId are left unchanged.
 *
 * @param {{cvnNode:string, jsessionid:string}} session
 * @param {object[]} pubs - Publications from getPublicaciones()
 * @param {object} [opts]
 * @param {number} [opts.concurrency=4] - Max parallel detail requests
 * @param {(done:number,total:number)=>void} [opts.onProgress] - Progress cb
 * @returns {Promise<object[]>} The same array with detail fields merged in
 */
export async function enrichPublicacionesWithDetail(
  { cvnNode, jsessionid },
  pubs,
  { concurrency = 4, onProgress } = {},
) {
  const withId = pubs.filter((p) => p.itemId);
  let done = 0;

  // Simple bounded-concurrency pool
  let cursor = 0;
  async function worker() {
    while (cursor < withId.length) {
      const i = cursor++;
      const pub = withId[i];
      try {
        const detail = await getPublicacionDetail(
          { cvnNode, jsessionid },
          pub.itemId,
        );
        if (detail) Object.assign(pub, detail);
      } catch (err) {
        console.error(
          `Detail fetch failed for "${pub.titulo?.slice(0, 40)}": ${err.message}`,
        );
      }
      done++;
      if (onProgress) onProgress(done, withId.length);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, withId.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return pubs;
}

// --- Congresos ---

function getCongresosPayload(lang = "spa", section = "060.010.020.000") {
  // Section 060.010.020.000 = "Trabajos presentados en congresos nacionales o internacionales"
  // Page size -1 returns all records at once
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getCongresos({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getCongresosPayload(),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --congresos --direct`,
      );
    } else {
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return null;
  }

  const data = parseCongresosResponse(body);
  if (!data || data.length === 0) {
    console.error("Failed to parse congresos from RPC response.");
    return null;
  }

  return data;
}

/**
 * Build DataGridControlService.persistirBeans for a new congreso.
 *
 * Derived byte-for-byte from captures/congreso_persistirBeans_1.txt:
 *   060.010.020.030 -> titulo                         (CvnStringId)
 *   060.010.020.190 -> fecha de celebración          (CvnDateDayMonthYearId)
 *   060.010.020.100 -> nombre del congreso            (CvnStringId)
 *   060.010.020.010 -> tipo de evento code            (CvnStringId)
 *   060.010.020.050 -> tipo de participación code     (CvnStringId)
 *
 * Exact request string-table positions in that capture (1-based):
 *   5 CvnItemIdBean; 6 AutoPersistantHashSet (the collection token);
 *   7 CvnStringId; 10 java.lang.Boolean; 11 CvnDateDayMonthYearId;
 *   12 java.lang.Integer. There is NO java.util.HashMap token and NO
 *   java.lang.String token in this persist request; those types occur in
 *   other response/request graphs, not this captured bean-set serialization.
 * Positions after 6 are allocated in first-use order, so optional values are
 * added through the same GWT string-table de-duplication rule below.
 */
export function buildPersistirCongresoPayload(congreso) {
  const st = [
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    GWT.SERVICES.DataGridControlService,
    "persistirBeans",
  ];
  const stringPosition = (value) => {
    const text = String(value);
    let index = st.indexOf(text);
    if (index < 0) {
      st.push(text);
      index = st.length - 1;
    }
    return index + 1;
  };

  const CvnItemIdBean = stringPosition(
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022",
  );
  const AutoPersistantHashSet = stringPosition(
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502",
  );
  const beans = [];
  const addStringBean = (value, fieldCode) => {
    const CvnStringId = stringPosition(
      "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168",
    );
    const valuePosition = stringPosition(value);
    const fieldPosition = stringPosition(fieldCode);
    const BooleanType = stringPosition("java.lang.Boolean/476441737");
    beans.push([
      CvnStringId,
      0,
      valuePosition,
      0,
      fieldPosition,
      -1,
      0,
      BooleanType,
      0,
    ]);
  };
  const addDateBean = (value, fieldCode) => {
    const parts = String(value).split("/").map(Number);
    const hasDay = parts.length === 3;
    const [day, month, year] = hasDay
      ? parts
      : [null, parts[0], parts[1]];
    const DateType = stringPosition(
      hasDay
        ? "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270"
        : "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615",
    );
    const IntegerType = stringPosition("java.lang.Integer/3438268394");
    const fieldPosition = stringPosition(fieldCode);
    const BooleanType = stringPosition("java.lang.Boolean/476441737");
    const dateTokens = [DateType, 0];
    if (hasDay) dateTokens.push(IntegerType, day, 0);
    dateTokens.push(
      IntegerType,
      month,
      0,
      IntegerType,
      year,
      0,
      fieldPosition,
      -1,
      0,
      BooleanType,
      0,
    );
    beans.push(dateTokens);
  };

  addStringBean(congreso.titulo, "060.010.020.030");
  addDateBean(congreso.fecha, "060.010.020.190");
  addStringBean(congreso.nombreCongreso, "060.010.020.100");
  if (congreso.tipoEventoCodigo) {
    addStringBean(congreso.tipoEventoCodigo, "060.010.020.010");
  }
  if (congreso.tipoParticipacionCodigo) {
    addStringBean(congreso.tipoParticipacionCodigo, "060.010.020.050");
  }

  const unsupported = [
    "fechaFin",
    "ciudadCelebracion",
    "paisCelebracionCodigo",
    "regionCelebracionCodigo",
    "entidadOrganizadora",
    "ciudadEntidadOrganizadora",
    "paisEntidadOrganizadoraCodigo",
    "regionEntidadOrganizadoraCodigo",
    "tituloPublicacion",
    "formaContribucionCodigo",
    "fechaPublicacion",
    "nombrePublicacion",
    "comiteAdmisionCodigo",
    "ambitoCodigo",
    "intervencionCodigo",
    "volumen",
    "numero",
    "paginaInicial",
    "paginaFinal",
    "editorial",
    "isbn",
    "issn",
    "depositoLegal",
    "publicacionActaCodigo",
    "url",
    "paisPublicacionCodigo",
    "regionPublicacionCodigo",
    "resultadosRelevantes",
  ].filter((field) => congreso[field] != null && congreso[field] !== "");
  if (unsupported.length) {
    throw new Error(
      `Direct congreso insertion has no captured mapping for: ${unsupported.join(", ")}`,
    );
  }

  const sectionPosition = stringPosition("060.010.020.000");
  const BooleanType = stringPosition("java.lang.Boolean/476441737");
  const data = [
    1,
    2,
    3,
    4,
    1,
    CvnItemIdBean,
    CvnItemIdBean,
    0,
    AutoPersistantHashSet,
    -1,
    beans.length,
    ...beans.flat(),
    0,
    0,
    sectionPosition,
    0,
    0,
    BooleanType,
    0,
  ];
  return ["7", "0", st.length, ...st, ...data].join("|") + "|";
}

export async function addCongresoDirect(
  { cvnNode, jsessionid },
  congreso,
) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return false;
  }

  let payload;
  try {
    payload = buildPersistirCongresoPayload(congreso);
  } catch (err) {
    console.error(`  ${err.message}`);
    return false;
  }
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    payload,
  );
  if (!ok) {
    if (status === 403) console.error("Session expired (HTTP 403).");
    else console.error(`RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    return false;
  }
  if (body.startsWith("//OK")) {
    console.log("  ✅ persistirBeans response: OK");
    return true;
  }
  if (body.startsWith("//EX")) {
    console.error(`  ❌ Server error: ${body.slice(0, 200)}`);
    return false;
  }
  console.error(`  ❌ Unexpected response: ${body.slice(0, 200)}`);
  return false;
}

// --- Divulgación ---

function getDivulgacionPayload(lang = "spa", section = "060.010.040.000") {
  // Section 060.010.040.000 = "Actividades de divulgación"
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getDivulgacion({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getDivulgacionPayload(),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --divulgacion --direct`,
      );
    } else {
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return null;
  }

  const data = parseDivulgacionResponse(body);
  if (!data || data.length === 0) {
    console.error("Failed to parse divulgacion from RPC response.");
    return null;
  }

  return data;
}

// --- Comités ---

function getComitesPayload(lang = "spa", section = "060.020.010.000") {
  // Section 060.020.010.000 = "Comités científicos, técnicos y/o asesores"
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getComites({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getComitesPayload(),
  );

  if (!ok) {
    if (status === 403) {
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --comites --direct`,
      );
    } else {
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return null;
  }

  const data = parseComitesResponse(body);
  if (!data) {
    console.error("Failed to parse comites from RPC response.");
    return null;
  }

  return data;
}

// --- Estancias ---

function getEstanciasPayload(lang = "spa", section = "060.010.050.000") {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getEstancias({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getEstanciasPayload(),
  );
  if (!ok) {
    if (status === 403)
      console.error(
        `Session expired (HTTP 403).\nRun: cvn-cli --auth && cvn-cli --estancias --direct`,
      );
    else
      console.error(`RPC call failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    return null;
  }
  const data = parseEstanciasResponse(body);
  if (!data) {
    console.error("Failed to parse estancias from RPC response.");
    return null;
  }
  return data;
}

// --- Períodos ---

function getPeriodosPayload(lang = "spa", section = "060.030.070.000") {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getPeriodos({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in.");
    return null;
  }
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getPeriodosPayload(),
  );
  if (!ok) {
    if (status === 403)
      console.error(
        "Session expired.\nRun: cvn-cli --auth && cvn-cli --periodos --direct",
      );
    else console.error(`RPC failed: HTTP ${status}`);
    return null;
  }
  const data = parsePeriodosResponse(body);
  if (!data) {
    console.error("Failed to parse periodos.");
    return null;
  }
  return data;
}

const PERIODO_SECTION = "060.030.070.000";
const PERIODO_ACTION_CODES = {
  "Sexenio CNEAI": "010",
  Quinquenio: "020",
};
const PERIODO_ACTIVITY_CODES = {
  Investigación: "000",
  Investigacion: "000",
  "Ikerketa (Investigación)": "000",
  Ikerketa: "000",
  Docencia: "020",
  Docente: "020",
  Irakaskuntza: "020",
};
const NBSP = "\u00a0";

function parseDayMonthYear(value, fieldName = "fechaObtencion") {
  const m = String(value || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) {
    throw new Error(`${fieldName} must use dd/mm/yyyy format.`);
  }
  return {
    day: Number(m[1]),
    month: Number(m[2]),
    year: Number(m[3]),
  };
}

function periodoActionCode(periodo) {
  const code = PERIODO_ACTION_CODES[periodo.nombreActuacion];
  if (!code) {
    throw new Error(
      `Unsupported nombreActuacion: ${periodo.nombreActuacion || "(empty)"}`,
    );
  }
  return code;
}

function periodoActivityCode(periodo, actionCode) {
  const explicit = PERIODO_ACTIVITY_CODES[periodo.tipoActividad];
  if (explicit) return explicit;
  return actionCode === "010" ? "000" : "020";
}

function buildPeriodoBaseStringTable() {
  return [
    GWT.MODULE_BASE, // 1
    GWT.STRONG_NAMES.DataGridControlService, // 2
    GWT.SERVICES.DataGridControlService, // 3
    "persistirBeans", // 4
  ];
}

/**
 * Build a direct `persistirBeans` insert for one "Periodos de actividad..."
 * row. This mirrors the live browser captures:
 *
 * - Quinquenio with entidad: captures/periodos_persistirBeans_1.txt
 * - Sexenio CNEAI: captures/periodos_persistirBeans_5.txt
 *
 * @param {object} periodo
 * @returns {string}
 */
export function buildPersistirPeriodoPayload(periodo) {
  const actionCode = periodoActionCode(periodo);
  return actionCode === "010"
    ? buildPersistirSexenioPayload(periodo, actionCode)
    : buildPersistirQuinquenioPayload(periodo, actionCode);
}

function buildPersistirQuinquenioPayload(periodo, actionCode) {
  const date = parseDayMonthYear(periodo.fechaObtencion);
  const startYear = String(periodo.anioInicio || "");
  const endYear = String(periodo.anioFinalizacion || "");
  const calificacion = String(periodo.calificacion || "Aceptado");
  const entidad = String(periodo.entidadAcreditante || "");
  if (!startYear || !endYear) {
    throw new Error("Quinquenio requires anioInicio and anioFinalizacion.");
  }

  const st = [
    ...buildPeriodoBaseStringTable(),
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022", // 5
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502", // 6
    "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168", // 7
    actionCode, // 8 Nombre de la actuacion
    "060.030.070.160", // 9
    "java.lang.Boolean/476441737", // 10
    "060.030.070.170", // 11 Tipo de actividad
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270", // 12
    "java.lang.Integer/3438268394", // 13
    "060.030.070.110", // 14 Fecha de obtencion
    startYear, // 15
    "060.030.070.190", // 16 Año de inicio
    endYear, // 17
    "060.030.070.200", // 18 Año de finalizacion
    "es.fecyt.cvn.codes.idBeans.beans.CvnTitleIdBean/1458010096", // 19
    NBSP, // 20 internal blank title
    "060.030.070.250", // 21
    calificacion, // 22
    "060.030.070.220", // 23 Calificacion Obtenida
  ];

  const hasEntidad = !!entidad;
  if (hasEntidad) {
    st.push(
      "es.fecyt.cvn.codes.idBeans.beans.CvnEntityIdBean/1392153460", // 24
      entidad, // 25
      "060.030.070.050", // 26 Entidad acreditante
    );
  }
  const sectionPos = st.length + 1;
  st.push(PERIODO_SECTION);

  const ds = [
    1, 2, 3, 4, 1, 5, 5, 0,
    6, -1, hasEntidad ? 8 : 7,
    7, 0, 8, 0, 9, -1, 0, 10, 0,
    7, 0, 8, 0, 11, -1, 0, 10, 0,
    12, 0, 13, date.day, 0, 13, date.month, 0, 13, date.year, 0, 14, -1, 0, 10, 0,
    7, 0, 15, 0, 16, -1, 0, 10, 0,
    7, 0, 17, 0, 18, -1, 0, 10, 0,
    19, 0, 0, 20, 0, 21, -1, 0, 10, 0,
    7, 0, 22, 0, 23, -1, 0, 10, 0,
  ];

  if (hasEntidad) {
    ds.push(24, 0, 0, 25, 0, 26, -1, 0, 10, 0);
  }

  ds.push(0, 0, sectionPos, 0, 0, 10, 0);

  return ["7", "0", String(st.length), ...st, ...ds.map(String)].join("|") + "|";
}

function buildPersistirSexenioPayload(periodo, actionCode) {
  const date = parseDayMonthYear(periodo.fechaObtencion);
  const activityCode = periodoActivityCode(periodo, actionCode);
  const tramoVivo = String(periodo.tramoVivo || "Sí")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .startsWith("s")
    ? 1
    : 0;

  const st = [
    ...buildPeriodoBaseStringTable(),
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022", // 5
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502", // 6
    "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168", // 7
    actionCode, // 8 Nombre de la actuacion
    "060.030.070.160", // 9
    "java.lang.Boolean/476441737", // 10
    activityCode, // 11 Tipo de actividad
    "060.030.070.170", // 12
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270", // 13
    "java.lang.Integer/3438268394", // 14
    "060.030.070.110", // 15 Fecha de obtencion
    "es.fecyt.cvn.codes.idBeans.beans.CvnTitleIdBean/1458010096", // 16
    NBSP, // 17
    "060.030.070.250", // 18
    "es.fecyt.cvn.codes.idBeans.beans.CvnBooleanId/3774861023", // 19
    "060.030.070.230", // 20 Tramo vivo
    PERIODO_SECTION, // 21
  ];

  const ds = [
    1, 2, 3, 4, 1, 5, 5, 0,
    6, -1, 5,
    7, 0, 8, 0, 9, -1, 0, 10, 0,
    7, 0, 11, 0, 12, -1, 0, 10, 0,
    13, 0, 14, date.day, 0,
    ...(date.month === date.day ? [-8] : [14, date.month]),
    0, 14, date.year, 0, 15, -1, 0, 10, 0,
    16, 0, 0, 17, 0, 18, -1, 0, 10, 0,
    19, 0, 10, tramoVivo, 0, 20, -1, 0, 10, 0,
    0, 0, 21, 0, 0, 10, 0,
  ];

  return ["7", "0", String(st.length), ...st, ...ds.map(String)].join("|") + "|";
}

/**
 * Add periodos via direct GWT-RPC. Returns one result per requested row.
 *
 * @param {object} cookies - { cvnNode, jsessionid }
 * @param {object[]} periodos
 */
export async function addPeriodosDirect({ cvnNode, jsessionid }, periodos) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return { ok: false, results: [] };
  }

  const results = [];
  for (const [index, periodo] of periodos.entries()) {
    let payload;
    try {
      payload = buildPersistirPeriodoPayload(periodo);
    } catch (err) {
      results.push({ ok: false, periodo, error: err.message });
      continue;
    }

    console.log(
      `  Direct ${index + 1}/${periodos.length}: ${periodo.nombreActuacion} ` +
        `(${periodo.fechaObtencion}) — ${payload.split("|").length} tokens`,
    );

    const { ok, status, body } = await gwtFetch(
      "DataGridControlService.rpc",
      cookie,
      payload,
    );

    if (!ok) {
      const error =
        status === 403
          ? "Session expired."
          : `RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`;
      console.error(`  ❌ ${error}`);
      results.push({ ok: false, periodo, error });
      continue;
    }

    if (body.startsWith("//OK")) {
      console.log("  ✅ persistirBeans response: OK");
      results.push({ ok: true, periodo });
    } else if (body.startsWith("//EX")) {
      const error = body.slice(0, 300);
      console.error(`  ❌ Server error: ${error}`);
      results.push({ ok: false, periodo, error });
    } else {
      const error = `Unexpected response: ${body.slice(0, 200)}`;
      console.error(`  ❌ ${error}`);
      results.push({ ok: false, periodo, error });
    }
  }

  return { ok: results.every((r) => r.ok), results };
}

// --- Rich-text controls ---

function getRichTextControlPayload(lang = "spa", section) {
  return `7|0|9|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.EditControlService}|${GWT.SERVICES.EditControlService}|getResultadosForRichTextControl|java.lang.String/2004016611|java.lang.Integer/3438268394|java.lang.Boolean/476441737|${lang}|${section}|1|2|3|4|4|5|5|6|7|8|9|0|7|1|`;
}

async function getRichTextControl({ cvnNode, jsessionid }, section) {
  const state = await getRichTextControlState({ cvnNode, jsessionid }, section);
  if (!state) return null;
  return { texto: state.texto, html: state.html };
}

async function getRichTextControlState({ cvnNode, jsessionid }, section) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in.");
    return null;
  }
  const { ok, status, body } = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getRichTextControlPayload("spa", section),
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}`);
    return null;
  }
  return parseRichTextControlStateResponse(body);
}

function escapeGwtString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\!")
    .replace(/[\u0100-\uffff]/g, (char) =>
      `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
}

export function buildPersistirRichTextPayload({ html, texto, metadata }) {
  if (!metadata) throw new Error("Missing rich-text record metadata.");
  const {
    richTextIdentifier,
    sessionId,
    itemIdentifier,
    fieldCode,
    sectionCode,
  } = metadata;
  for (const [name, value] of Object.entries({
    richTextIdentifier,
    sessionId,
    itemIdentifier,
  })) {
    if (!Number.isInteger(value)) throw new Error(`Invalid ${name}.`);
  }
  if (!/^\d{3}(?:\.\d{3}){3}$/.test(fieldCode || "")) {
    throw new Error("Invalid rich-text fieldCode.");
  }
  if (!/^\d{3}(?:\.\d{3}){3}$/.test(sectionCode || "")) {
    throw new Error("Invalid rich-text sectionCode.");
  }

  const plainText = texto ?? htmlToText(html);
  const strings = [
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    GWT.SERVICES.DataGridControlService,
    "persistirBeans",
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022",
    "rO0ABXcEAAAAAA==",
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502",
    "es.fecyt.cvn.codes.idBeans.beans.CvnRichTextId/1351412615",
    escapeGwtString(html ?? ""),
    escapeGwtString(plainText),
    fieldCode,
    "java.lang.Integer/3438268394",
    "java.lang.Boolean/476441737",
    sectionCode,
  ];
  return [
    "7",
    "0",
    String(strings.length),
    ...strings,
    "1",
    "2",
    "3",
    "4",
    "1",
    "5",
    "5",
    "6",
    "7",
    "-1",
    "1",
    "8",
    "6",
    "9",
    "10",
    "6",
    "11",
    "-1",
    "12",
    String(richTextIdentifier),
    "13",
    "0",
    "12",
    String(sessionId),
    "6",
    "14",
    "0",
    "12",
    String(itemIdentifier),
    "13",
    "0",
    "",
  ].join("|");
}

async function setRichTextControl(session, section, value) {
  const state = await getRichTextControlState(session, section);
  if (!state?.metadata) {
    throw new Error(`Could not resolve rich-text metadata for ${section}.`);
  }
  if (state.metadata.sectionCode !== section) {
    throw new Error(
      `Rich-text section mismatch: expected ${section}, got ${state.metadata.sectionCode}.`,
    );
  }
  const payload = buildPersistirRichTextPayload({
    html: value.html,
    texto: value.texto,
    metadata: state.metadata,
  });
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookieHeader(session),
    payload,
  );
  if (!ok) throw new Error(`Rich-text save failed: HTTP ${status}.`);
  if (!body.startsWith("//OK")) {
    throw new Error(`Rich-text save failed: ${body.slice(0, 300)}`);
  }
  return { ok: true, sectionCode: section };
}

// --- Indicadores generales de calidad (rich text) ---
// Section: 060.010.060.000 — "Indicadores generales de calidad de la producción científica"
// Uses EditControlService.getResultadosForRichTextControl (same pattern as TEXTO_LIBRE)

export async function getIndicadoresGenerales({ cvnNode, jsessionid }) {
  return getRichTextControl({ cvnNode, jsessionid }, "060.010.060.000");
}

export async function setIndicadoresGenerales(session, value) {
  return setRichTextControl(session, "060.010.060.000", value);
}

// --- Resumen de texto libre y liderazgo (rich text) ---
// Sections captured live from #TEXTO_LIBRE on 2026-07-06:
//   070.010.000.000 — Resumen libre del currículum
//   070.050.010.000 — Otros méritos de liderazgo

export async function getTextoLibre({ cvnNode, jsessionid }) {
  const resumenLibreCurriculum = await getRichTextControl(
    { cvnNode, jsessionid },
    "070.010.000.000",
  );
  if (!resumenLibreCurriculum) return null;

  const otrosMeritosLiderazgo = await getRichTextControl(
    { cvnNode, jsessionid },
    "070.050.010.000",
  );
  if (!otrosMeritosLiderazgo) return null;

  return { resumenLibreCurriculum, otrosMeritosLiderazgo };
}

const TEXTO_LIBRE_SECTIONS = {
  resumenLibreCurriculum: "070.010.000.000",
  otrosMeritosLiderazgo: "070.050.010.000",
};

/**
 * Write one or both rich-text fields of the #TEXTO_LIBRE section.
 * @param {{cvnNode:string, jsessionid:string}} session
 * @param {Record<string, {html:string, texto:string}>} values - keyed by
 *   `resumenLibreCurriculum` / `otrosMeritosLiderazgo`; omitted fields are left
 *   untouched.
 * @returns {Promise<{ok:boolean, saved:string[]}>}
 */
export async function setTextoLibre(session, values) {
  const saved = [];
  for (const [key, section] of Object.entries(TEXTO_LIBRE_SECTIONS)) {
    const value = values?.[key];
    if (!value) continue;
    await setRichTextControl(session, section, value);
    saved.push(key);
  }
  if (saved.length === 0) {
    throw new Error("No texto libre fields to save.");
  }
  return { ok: true, saved };
}

// --- Situación profesional ---
// Captured live from #SITUACION_PROFESIONAL on 2026-07-20:
//   010.040.000.000 — Resumen de la actividad profesional (rich text)
//   010.010.000.000 — Situación profesional actual (DataGrid)
//   010.020.000.000 — Cargos y actividades anteriores (DataGrid)

function getSituacionProfesionalGridPayload(section) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getSituacionProfesional({ cvnNode, jsessionid }) {
  const session = { cvnNode, jsessionid };
  const cookie = cookieHeader(session);
  const { loggedIn } = await checkLogin(session);
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const [resumenResponse, actualResponse, anterioresResponse] =
    await Promise.all([
      gwtFetch(
        "EditControlService.rpc",
        cookie,
        getRichTextControlPayload("spa", "010.040.000.000"),
      ),
      gwtFetch(
        "DataGridControlService.rpc",
        cookie,
        getSituacionProfesionalGridPayload("010.010.000.000"),
      ),
      gwtFetch(
        "DataGridControlService.rpc",
        cookie,
        getSituacionProfesionalGridPayload("010.020.000.000"),
      ),
    ]);

  for (const response of [
    resumenResponse,
    actualResponse,
    anterioresResponse,
  ]) {
    if (!response.ok) {
      if (response.status === 403) console.error("Session expired.");
      else console.error(`RPC failed: HTTP ${response.status}`);
      return null;
    }
  }

  const resumenActividadProfesional = parseRichTextControlStateResponse(
    resumenResponse.body,
  );
  if (!resumenActividadProfesional) return null;

  return {
    resumenActividadProfesional: {
      texto: resumenActividadProfesional.texto,
      html: resumenActividadProfesional.html,
    },
    situacionProfesionalActual: parseSituacionProfesionalResponse(
      actualResponse.body,
    ),
    cargosAnteriores: parseSituacionProfesionalResponse(
      anterioresResponse.body,
    ),
  };
}

// --- Formación académica seleccionada ---
// Captured live from #FORMACION on 2026-07-20:
//   020.010.010.000 — Estudios de 1º y 2º ciclo
//   020.010.020.000 — Doctorados
//   020.060.000.000 — Conocimiento de idiomas
//   020.050.000.000 — Cursos y seminarios de mejora docente

const FORMACION_SECTIONS = {
  estudiosPrimerSegundoCiclo: "020.010.010.000",
  doctorados: "020.010.020.000",
  conocimientoIdiomas: "020.060.000.000",
  cursosMejoraDocente: "020.050.000.000",
};

function getFormacionGridPayload(section) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getFormacion({ cvnNode, jsessionid }) {
  const session = { cvnNode, jsessionid };
  const cookie = cookieHeader(session);
  const { loggedIn } = await checkLogin(session);
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const entries = Object.entries(FORMACION_SECTIONS);
  const responses = await Promise.all(
    entries.map(([, section]) =>
      gwtFetch(
        "DataGridControlService.rpc",
        cookie,
        getFormacionGridPayload(section),
      ),
    ),
  );

  const data = {};
  for (let index = 0; index < entries.length; index++) {
    const [key, section] = entries[index];
    const response = responses[index];
    if (!response.ok) {
      if (response.status === 403) console.error("Session expired.");
      else console.error(`RPC failed for ${section}: HTTP ${response.status}`);
      return null;
    }
    data[key] = parseFormacionResponse(response.body, section);
  }

  return data;
}

// --- Actividad docente seleccionada ---
// Captured live from #EXPERIENCIA_DOCENTE on 2026-07-20.

const DOCENTE_RICH_TEXT_SECTIONS = {
  pluralidadInterdisciplinariedadComplejidad: "030.120.000.000",
  otrosMeritosDocencia: "030.100.010.000",
};

const DOCENTE_GRID_SECTIONS = {
  direccionTesisTrabajosFinEstudios: "030.040.000.000",
  cursosSeminariosImpartidos: "030.060.000.000",
  materialPublicacionesDocentes: "030.070.000.000",
  proyectosInnovacionDocente: "030.080.000.000",
};

function getDocenteGridPayload(section) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getDocente({ cvnNode, jsessionid }) {
  const session = { cvnNode, jsessionid };
  const cookie = cookieHeader(session);
  const { loggedIn } = await checkLogin(session);
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const richEntries = Object.entries(DOCENTE_RICH_TEXT_SECTIONS);
  const gridEntries = Object.entries(DOCENTE_GRID_SECTIONS);
  const [richResponses, gridResponses] = await Promise.all([
    Promise.all(
      richEntries.map(([, section]) =>
        gwtFetch(
          "EditControlService.rpc",
          cookie,
          getRichTextControlPayload("spa", section),
        ),
      ),
    ),
    Promise.all(
      gridEntries.map(([, section]) =>
        gwtFetch(
          "DataGridControlService.rpc",
          cookie,
          getDocenteGridPayload(section),
        ),
      ),
    ),
  ]);

  const data = {};
  for (let index = 0; index < richEntries.length; index++) {
    const [key, section] = richEntries[index];
    const response = richResponses[index];
    if (!response.ok) {
      console.error(`RPC failed for ${section}: HTTP ${response.status}`);
      return null;
    }
    const state = parseRichTextControlStateResponse(response.body);
    if (!state) return null;
    data[key] = { texto: state.texto, html: state.html };
  }

  for (let index = 0; index < gridEntries.length; index++) {
    const [key, section] = gridEntries[index];
    const response = gridResponses[index];
    if (!response.ok) {
      console.error(`RPC failed for ${section}: HTTP ${response.status}`);
      return null;
    }
    data[key] = parseDocenteResponse(response.body, section);
  }

  return data;
}

// --- Experiencia científica y tecnológica con datos ---
// Captured live from #EXPERIENCIA_CIENTIFICA on 2026-07-20.

const EXPERIENCIA_CIENTIFICA_RICH_TEXT_SECTION = "050.040.000.000";
const EXPERIENCIA_CIENTIFICA_GRID_SECTIONS = {
  proyectosCompetitivos: "050.020.010.000",
  proyectosNoCompetitivos: "050.020.020.000",
};

function getExperienciaCientificaGridPayload(section) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getExperienciaCientifica({ cvnNode, jsessionid }) {
  const session = { cvnNode, jsessionid };
  const cookie = cookieHeader(session);
  const { loggedIn } = await checkLogin(session);
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return null;
  }

  const gridEntries = Object.entries(EXPERIENCIA_CIENTIFICA_GRID_SECTIONS);
  const [richResponse, gridResponses] = await Promise.all([
    gwtFetch(
      "EditControlService.rpc",
      cookie,
      getRichTextControlPayload("spa", EXPERIENCIA_CIENTIFICA_RICH_TEXT_SECTION),
    ),
    Promise.all(
      gridEntries.map(([, section]) =>
        gwtFetch(
          "DataGridControlService.rpc",
          cookie,
          getExperienciaCientificaGridPayload(section),
        ),
      ),
    ),
  ]);

  if (!richResponse.ok) {
    console.error(
      `RPC failed for ${EXPERIENCIA_CIENTIFICA_RICH_TEXT_SECTION}: HTTP ${richResponse.status}`,
    );
    return null;
  }
  const richState = parseRichTextControlStateResponse(richResponse.body);
  if (!richState) return null;

  const data = {
    transferenciaConocimiento: {
      texto: richState.texto,
      html: richState.html,
    },
  };
  for (let index = 0; index < gridEntries.length; index++) {
    const [key, section] = gridEntries[index];
    const response = gridResponses[index];
    if (!response.ok) {
      console.error(`RPC failed for ${section}: HTTP ${response.status}`);
      return null;
    }
    data[key] = parseExperienciaCientificaResponse(response.body, section);
  }
  return data;
}

// --- Otros méritos (free text) ---

function getOtrosMeritosPayload(lang = "spa", section = "060.030.110.000") {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|${lang}|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

export async function getOtrosMeritos({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in.");
    return null;
  }
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getOtrosMeritosPayload(),
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}`);
    return null;
  }
  return parseOtrosMeritosResponse(body);
}

// --- Índice H (Producción científica, section 060.010.000.000) ---
// DataGridControlService.beansPorPagina to LIST rows; persistirBeans to ADD.
// Field codes (verified live 2026-06-25):
//   060.010.000.010  valor   (CvnDoubleId — the H number)
//   060.010.000.020  fecha   (CvnDateMonthYearId — MM/YYYY)
//   060.010.000.030  fuente  (CvnStringId — literal source label)

function getIndiceHListPayload(section = "060.010.000.000") {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
}

/** List existing H-Index rows. Returns [] or null on failure. */
export async function getIndiceHList({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in.");
    return null;
  }
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    getIndiceHListPayload(),
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}`);
    return null;
  }
  return parseIndiceHResponse(body);
}

/**
 * Build the GWT-RPC persistirBeans payload for ONE H-Index row.
 *
 * Reverse-engineered + empirically verified against a live CVN session
 * (2026-06-25). The row is a CvnItemBean holding an AutoPersistantHashSet of
 * 3 beans — valor (CvnDoubleId), fecha (CvnDateMonthYearId) and fuente
 * (CvnStringId). Read direction is irrelevant for the WRITE; the structure
 * mirrors the publication persistirBeans (same DataGridControlService).
 *
 * Bean serialization per field (decoded from a publication capture):
 *   CvnDoubleId:        DoubleId|0|Double|<rawNum>|0
 *   CvnDateMonthYearId: DateMonthYearId|0|Integer|<month>|0|Integer|<year>|0
 *   CvnStringId:        StringId|0|<strRef>|0
 * each followed by the field-code marker:  <fieldCode>|-1|0|Boolean|0
 *
 * @param {object} meta
 * @param {number} meta.hIndex   - the H-Index value (e.g. 15)
 * @param {string} meta.fuente   - source label (e.g. "GOOGLE SCHOLAR")
 * @param {object} meta.fecha    - { month, year } (default: today)
 * @returns {string} GWT-RPC payload
 */
export function buildPersistirIndiceHPayload(meta) {
  const { hIndex = 0, fuente = "GOOGLE SCHOLAR" } = meta;
  const now = new Date();
  const month = meta.fecha?.month ?? now.getMonth() + 1;
  const year = meta.fecha?.year ?? now.getFullYear();

  // String table (1-based): 4 built-in + entries.
  const st = [
    GWT.MODULE_BASE, // 1
    GWT.STRONG_NAMES.DataGridControlService, // 2
    GWT.SERVICES.DataGridControlService, // 3
    "persistirBeans", // 4
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022", // 5
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502", // 6
    "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168", // 7
    "java.lang.Boolean/476441737", // 8
    "java.lang.Integer/3438268394", // 9
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615", // 10
    "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761", // 11
    "java.lang.Double/858496421", // 12
    "060.010.000.010", // 13 valor field
    "060.010.000.020", // 14 fecha field
    "060.010.000.030", // 15 fuente field
    String(fuente), // 16 fuente value
    "060.010.000.000", // 17 section
  ];

  const ds = [
    // GWT invocation trailer (param types + flags) — constant for persistirBeans
    1, 2, 3, 4, 1, 5, 5, 0,
    // CvnItemBean → AutoPersistantHashSet of 3 beans
    6, -1, 3,
    // bean 1 — valor (CvnDoubleId): DoubleId|0|Double|<H>|0 | field 13|-1|0|Bool|0
    11, 0, 12, hIndex, 0, 13, -1, 0, 8, 0,
    // bean 2 — fecha (CvnDateMonthYearId): Date|0|Int|<m>|0|Int|<y>|0 | field 14|-1|0|Bool|0
    10, 0, 9, month, 0, 9, year, 0, 14, -1, 0, 8, 0,
    // bean 3 — fuente (CvnStringId): StringId|0|<ref>|0 | field 15|-1|0|Bool|0
    7, 0, 16, 0, 15, -1, 0, 8, 0,
    // section trailer
    0, 0, 17, 0, 0, 8, 0,
  ];

  return ["7", "0", String(st.length), ...st, ...ds.map(String)].join("|") + "|";
}

/**
 * Add an H-Index row via direct GWT-RPC. Returns { ok, rows } where rows is the
 * post-save list (so the caller can report the new value).
 *
 * @param {object} cookies - { cvnNode, jsessionid }
 * @param {object} meta    - { hIndex, fuente, fecha:{month,year} }
 */
export async function addIndiceHDirect({ cvnNode, jsessionid }, meta) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return { ok: false };
  }

  const payload = buildPersistirIndiceHPayload(meta);
  console.log(
    `  Payload: ${payload.length} chars, ${payload.split("|").length} tokens`,
  );

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    payload,
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    return { ok: false };
  }

  if (body.startsWith("//OK")) {
    console.log("  ✅ persistirBeans response: OK");
    return { ok: true };
  }
  if (body.startsWith("//EX")) {
    console.error(`  ❌ Server error: ${body.slice(0, 300)}`);
    return { ok: false, error: body.slice(0, 300) };
  }
  console.error(`  ❌ Unexpected response: ${body.slice(0, 200)}`);
  return { ok: false };
}

// --- Índice de impacto (JCR) — direct merge into a publication ---
//
// The JCR impact-factor row is embedded in the publication's FULL persistirBeans
// (section 060.010.010.000): saving re-writes the entire record. The direct path
// therefore MERGES: fetch the current detail → rebuild the bean graph with the
// existing per-bean cvnIds → append one new "Índice de impacto" row → persist.
//
// Structure reverse-engineered from captures/impacto_persistirBeans_1.txt (a
// live capture for publication 100038). The impacto block is serialized
// twice (bean graph + grid cache); the 6 per-row beans are:
//   Fuente(190) CvnCodeGroupId="000" | Categoría(240) CvnTitleIdBean=free text |
//   Índice(180) CvnStringId=IF | Posición(250) CvnDoubleId=rank |
//   NumRevistas(260) CvnDoubleId=total | Dentro25(330) CvnBooleanId=0/1
// See /memories/repo/cvn-impacto-structure.md for the full token-by-token map.

/**
 * Tail tokens for a scalar publication bean's cvnId slot (the tokens that
 * follow the `-1` after a scalar field code).
 *
 * A bean LOADED from the server carries its assigned cvnId: the tail is
 * `Integer|cvnId|Boolean|0`. But some publications never stored certain scalar
 * fields (grado/posicionFirma/numTotal are commonly absent), so the parsed
 * detail has cvnId=null there. Emitting `null` verbatim makes the server fail to
 * deserialize an Integer → HTTP 500. For such absent fields we emit the
 * freshly-added form `0|Boolean|0` (no cvnId) — exactly the shape the
 * DOI/fecha/author beans always use, and the shape every field has on a brand-
 * new publication save (which the server handles fine). Returns the tokens to
 * spread after the `-1` separator following the field code.
 *
 * @param {object} P    - the string-table position map (needs P.Integer, P.Boolean)
 * @param {number|null} cvnId
 * @returns {Array}
 */
function scalarIdTail(P, cvnId) {
  return Number.isInteger(cvnId) && cvnId > 1000
    ? [P.Integer, cvnId, P.Boolean, 0]
    : [0, P.Boolean, 0];
}

// CVN_AGENCY_B dropdown code for WOS (JCR) — hardcoded source.
const IMPACTO_FUENTE_WOS = "000";

/**
 * Build the persistirBeans payload that re-saves a publication with an added
 * (or replaced) "Índice de impacto" row.
 *
 * @param {object} detail - Output of parsePublicacionDetailForMerge (raw values + cvnIds + authors + parentCvnId)
 * @param {object} jcr    - JCR data from jcr.js fetchJcrData() (categoria, indiceImpacto, posicion, numRevistas, dentro25)
 * @param {number} itemId - The publication's item ID
 * @returns {string} GWT-RPC payload string
 */
export function buildPersistirImpactoPayload(detail, jcr, itemId) {
  const N = detail.autores.length;
  const dentro25Val = jcr.dentro25 ? 1 : 0; // CvnBooleanId: 1=Sí, 0=No

  // --- Build the string table (1-based positions). [1-4] are filled by the
  //     assembler; user strings start at [5]. We keep a parallel pos{} map. ---
  const st = [];
  const pos = {}; // semantic name → 1-based position
  const byValue = {}; // string value → position (for dedup, mirroring GWT's table)
  let pi = 0;
  const add = (name, value) => {
    pi += 1;
    pos[name] = pi + 4; // +4 because assembler prepends positions 1-4
    st.push(value);
    if (!(value in byValue)) byValue[value] = pos[name];
    return pos[name];
  };
  // Add OR reuse an existing string-table position for a value (GWT dedups the
  // string table; authors with identical givenNames — e.g. two "R." — share one
  // entry). Returns the position to reference.
  const reuse = (name, value) => {
    if (value in byValue) {
      pos[name] = byValue[value];
      return pos[name];
    }
    return add(name, value);
  };

  add("CvnItemIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022");
  add("SEP", "rO0ABXcEAAAAAA==");
  add("HashSet", "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502");
  add("CvnStringId", "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168");
  add("gradoVal", String(detail.gradoCodigo || "070"));
  add("f060", "060.010.010.060");
  add("Integer", "java.lang.Integer/3438268394");
  add("Boolean", "java.lang.Boolean/476441737");
  add("CvnVolumeIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnVolumeIdBean/2561627846");
  add("empty", "");
  add("volumenVal", String(detail.volumen || ""));
  add("f080", "060.010.010.080");
  add("CvnPageIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnPageIdBean/3166404523");
  add("pageStart", String(detail.pageStart || ""));
  add("f090", "060.010.010.090");
  add("CvnDoubleId", "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761");
  add("Double", "java.lang.Double/858496421");
  add("f050", "060.010.010.050");
  add("nombreVal", String(detail.nombrePublicacion || ""));
  add("f210", "060.010.010.210");
  add("soporteVal", String(detail.soporteCodigo || "057"));
  add("f070", "060.010.010.070");
  add("editorialVal", String(detail.editorial || ""));
  add("f100", "060.010.010.100");
  add("f380", "060.010.010.380");
  add("tituloVal", String(detail.titulo || ""));
  add("f030", "060.010.010.030");
  add("tipoVal", String(detail.tipoCodigo || "020"));
  add("f010", "060.010.010.010");
  const publicationDateType =
    detail.publicationDate?.type ||
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615";
  add("PublicationDateType", publicationDateType);
  add("f140", "060.010.010.140");
  add("CvnAuthorIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnAuthorIdBean/907127844");
  add("CvnFamilyNameIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnFamilyNameIdBean/3486228892");
  // Author names — A1 layout: firstFamilyName, f040 (shared field code), givenName, firma.
  // A2..N: firstFamilyName, givenName, firma (reuse f040). Name strings are deduped
  // (two authors with the same givenName share one string-table entry, as GWT does).
  reuse("a1Family", String(detail.autores[0]?.firstFamilyName || ""));
  if (detail.autores[0]?.secondFamilyName) {
    reuse("a1SecondFamily", String(detail.autores[0].secondFamilyName));
  }
  add("f040", "060.010.010.040");
  reuse("a1Given", String(detail.autores[0]?.givenName || ""));
  reuse("a1Firma", String(detail.autores[0]?.firma || ""));
  for (let i = 1; i < N; i++) {
    reuse(`a${i + 1}Family`, String(detail.autores[i]?.firstFamilyName || ""));
    if (detail.autores[i]?.secondFamilyName) {
      reuse(
        `a${i + 1}SecondFamily`,
        String(detail.autores[i].secondFamilyName),
      );
    }
    reuse(`a${i + 1}Given`, String(detail.autores[i]?.givenName || ""));
    reuse(`a${i + 1}Firma`, String(detail.autores[i]?.firma || ""));
  }
  add("CvnExternalPKIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnExternalPKIdBean/1597791019");
  add("doiTipo", "040");
  add("doiVal", String(detail.doi || ""));
  add("f400", "060.010.010.400");
  const issnCandidates = Array.isArray(detail.issns) && detail.issns.length
    ? detail.issns
    : detail.issn
      ? [{ value: detail.issn, cvnId: detail.issnCvnId ?? null }]
      : [];
  // CVN permits only one selected ISSN; multiple values leave the form in an
  // invalid "ISSN duplicados" state and block every later save.
  const issns = issnCandidates.slice(0, 1);
  if (issns.length) {
    add("issnTipo", "010");
    issns.forEach((entry, index) =>
      reuse(`issnVal${index}`, String(entry.value)),
    );
    add("f160", "060.010.010.160");
  }
  if (detail.resultadosRelevantes) {
    add("resultadosRelevantesVal", String(detail.resultadosRelevantes));
    add("f290", "060.010.010.290");
  }
  if (detail.resenas !== null && detail.resenas !== undefined) {
    add("f340", "060.010.010.340");
  }
  if (detail.publicacionRelevante !== null && detail.publicacionRelevante !== undefined) {
    add("f300", "060.010.010.300");
  }
  if (detail.autorCorrespondencia !== null && detail.autorCorrespondencia !== undefined) {
    add("f390", "060.010.010.390");
  }
  add("CvnCodeGroupId", "es.fecyt.cvn.codes.idBeans.beans.CvnCodeGroupId/487567415");
  add("fuenteVal", IMPACTO_FUENTE_WOS);
  add("f190", "060.010.010.190");
  add("CvnTitleIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnTitleIdBean/1458010096");
  add("categoriaVal", String(jcr.categoria || ""));
  add("f240", "060.010.010.240");
  // Índice de impacto carries the IF + quartile (e.g. "1.9 (Q3)"). Mirrors the
  // browser-mode formatting in src/impacto.js formatIndiceImpacto().
  const indiceVal =
    jcr.quartile && String(jcr.quartile).toUpperCase() !== "N/A"
      ? `${jcr.indiceImpacto || ""} (${jcr.quartile})`
      : String(jcr.indiceImpacto || "");
  add("indiceVal", indiceVal);
  add("f180", "060.010.010.180");
  add("f250", "060.010.010.250");
  add("f260", "060.010.010.260");
  add("CvnBooleanId", "es.fecyt.cvn.codes.idBeans.beans.CvnBooleanId/3774861023");
  add("f330", "060.010.010.330");
  add("section", "060.010.010.000");

  const strCount = 4 + st.length;

  // --- Build the data stream, reproducing the captured structure exactly. ---
  const P = pos;
  const ds = [];

  // Params trailer (EDIT form): 1|2|3|4|1|5|5|SEP
  ds.push(1, 2, 3, 4, 1, 5, 5, P.SEP);

  // HashSet header: HashSet|-1|<beanCount>.
  //   The slot after -1 is the COUNT of top-level beans actually emitted. GWT
  //   always reads it as an int count (never as a string back-ref) — so the old
  //   code's P.pageStart only worked by coincidence: pageStart's fixed
  //   string-table position (18) happened to equal the bean count for the
  //   5-author capture. Any other author count desyncs the count → HTTP 500.
  //
  //   A field the publication never stored (parsed cvnId is null) is OMITTED:
  //   the browser only serializes beans it loaded from the detail response, and
  //   re-saving one that isn't there (even as "freshly added") is rejected by
  //   the server. So grado/posicionFirma/numTotal/DOI are emitted only when
  //   present. (e.g. this publication has no grado/posicionFirma/numTotal/DOI.)
  const present = (id) => Number.isInteger(id) && id > 1000;
  const scalarEmit = [
    present(detail.gradoCvnId) && [P.CvnStringId, P.SEP, P.gradoVal, P.SEP, P.f060, -1, P.Integer, detail.gradoCvnId, P.Boolean, 0],
    present(detail.volumenCvnId) && detail.volumen !== "" && [P.CvnVolumeIdBean, P.SEP, P.empty, P.volumenVal, P.SEP, P.f080, -1, P.Integer, detail.volumenCvnId, P.Boolean, 0],
    present(detail.paginasCvnId) && detail.pageStart !== "" && [P.CvnPageIdBean, P.SEP, P.empty, P.pageStart, P.SEP, P.f090, -1, P.Integer, detail.paginasCvnId, P.Boolean, 0],
    present(detail.posicionFirmaCvnId) && [P.CvnDoubleId, P.SEP, P.Double, Number(detail.posicionFirma) || 1, P.SEP, P.f050, -1, P.Integer, detail.posicionFirmaCvnId, P.Boolean, 0],
    present(detail.nombreCvnId) && [P.CvnStringId, P.SEP, P.nombreVal, P.SEP, P.f210, -1, P.Integer, detail.nombreCvnId, P.Boolean, 0],
    present(detail.soporteCvnId) && [P.CvnStringId, P.SEP, P.soporteVal, P.SEP, P.f070, -1, P.Integer, detail.soporteCvnId, P.Boolean, 0],
    present(detail.editorialCvnId) && detail.editorial !== "" && [P.CvnStringId, P.SEP, P.editorialVal, P.SEP, P.f100, -1, P.Integer, detail.editorialCvnId, P.Boolean, 0],
    present(detail.numTotalCvnId) && [P.CvnDoubleId, P.SEP, P.Double, Number(detail.numTotalAutores) || N, P.SEP, P.f380, -1, P.Integer, detail.numTotalCvnId, P.Boolean, 0],
    present(detail.tituloCvnId) && [P.CvnStringId, P.SEP, P.tituloVal, P.SEP, P.f030, -1, P.Integer, detail.tituloCvnId, P.Boolean, 0],
    present(detail.tipoCvnId) && [P.CvnStringId, P.SEP, P.tipoVal, P.SEP, P.f010, -1, P.Integer, detail.tipoCvnId, P.Boolean, 0],
    present(detail.resultadosRelevantesCvnId) && detail.resultadosRelevantes !== "" && [P.CvnStringId, P.SEP, P.resultadosRelevantesVal, P.SEP, P.f290, -1, P.Integer, detail.resultadosRelevantesCvnId, P.Boolean, 0],
    present(detail.resenasCvnId) && [P.CvnDoubleId, P.SEP, P.Double, Number(detail.resenas) || 0, P.SEP, P.f340, -1, P.Integer, detail.resenasCvnId, P.Boolean, 0],
    present(detail.publicacionRelevanteCvnId) && [P.CvnBooleanId, P.SEP, P.Boolean, detail.publicacionRelevante ? 1 : 0, P.SEP, P.f300, -1, P.Integer, detail.publicacionRelevanteCvnId, P.Boolean, 0],
    present(detail.autorCorrespondenciaCvnId) && [P.CvnBooleanId, P.SEP, P.Boolean, detail.autorCorrespondencia ? 1 : 0, P.SEP, P.f390, -1, P.Integer, detail.autorCorrespondenciaCvnId, P.Boolean, 0],
  ].filter(Boolean);
  const hasDoi = Boolean(detail.doi);
  const externalBeanCount = Number(hasDoi) + issns.length;
  const beanCount = scalarEmit.length + 1 /*fecha*/ + N /*authors*/ + externalBeanCount + 1 /*impacto container*/;
  ds.push(P.HashSet, -1, beanCount);
  for (const bean of scalarEmit) ds.push(...bean);

  // Bean: Fecha (140). Preserve the exact precision loaded from CVN instead
  // of manufacturing a month from a string-table position.
  const publicationDate = detail.publicationDate || {};
  const publicationYear = Number(publicationDate.year ?? detail.year) || 0;
  let dateObjectCount;
  if (String(publicationDateType).includes("DateDayMonthYearId")) {
    dateObjectCount = 5;
    ds.push(
      P.PublicationDateType, 0,
      P.Integer, Number(publicationDate.day) || 0, 0,
      P.Integer, Number(publicationDate.month) || 0, 0,
      P.Integer, publicationYear, 0, P.f140,
      -1, 0, P.Boolean, 0,
    );
  } else if (String(publicationDateType).includes("DateMonthYearId")) {
    dateObjectCount = 4;
    ds.push(
      P.PublicationDateType, 0,
      P.Integer, Number(publicationDate.month) || 0, 0,
      P.Integer, publicationYear, 0, P.f140,
      -1, 0, P.Boolean, 0,
    );
  } else {
    // Year-only date bean.
    dateObjectCount = 3;
    ds.push(
      P.PublicationDateType, 0,
      P.Integer, publicationYear, 0, P.f140,
      -1, 0, P.Boolean, 0,
    );
  }

  // Authors (22 tokens each):
  //   CvnAuthorIdBean|0|CvnFamilyNameIdBean|0|firstFamilyName|empty|0|f040|0|0|Boolean|0|
  //   givenName|firma|Integer|<order>|0|f040|-1|0|Boolean|0
  for (let i = 0; i < N; i++) {
    const a = detail.autores[i];
    const fam = i === 0 ? P.a1Family : P[`a${i + 1}Family`];
    const giv = i === 0 ? P.a1Given : P[`a${i + 1}Given`];
    const fir = i === 0 ? P.a1Firma : P[`a${i + 1}Firma`];
    ds.push(
      P.CvnAuthorIdBean, 0, P.CvnFamilyNameIdBean, 0, fam,
      a.secondFamilyName ? P[`a${i + 1}SecondFamily`] : P.empty,
      0, P.f040, 0, 0, P.Boolean, 0,
      giv, fir, P.Integer, a.order, 0, P.f040, -1, 0, P.Boolean, 0,
    );
  }

  // Bean: DOI (400) — only emitted when the publication actually has a DOI.
  // A publication with no stored DOI sends no identifier bean (the browser omits
  // it too); beanCount above already excludes it when hasDoi is false. Emitting
  // an empty identifier bean makes the server reject the payload.
  if (hasDoi) {
    ds.push(
      P.CvnExternalPKIdBean, 0, P.empty, P.doiTipo, P.doiVal, 0, P.f400,
      -1, 0, P.Boolean, 0,
    );
  }

  // Preserve the existing ISBN/ISSN bean when rebuilding the publication.
  // It is a different CVN field/subtype from DOI despite sharing the bean type.
  for (let i = 0; i < issns.length; i++) {
    ds.push(
      P.CvnExternalPKIdBean, 0, P.empty, P.issnTipo, P[`issnVal${i}`], 0, P.f160,
      -1, 0, P.Boolean, 0,
    );
  }

  // --- Impacto block (serialized twice: bean graph + grid cache) ---
  // GWT back-references use the one-based index of the serialized object.
  // Count the publication set and four impacto preamble objects. Each scalar
  // has an id and a flag, and Double/Boolean scalars also box their value.
  // Author beans emit five objects each, and external identifiers emit two.
  const scalarObjectCount = scalarEmit.reduce(
    (count, [type]) => count + (type === P.CvnDoubleId || type === P.CvnBooleanId ? 4 : 3),
    0,
  );
  const impactoBackref = -(
    1 + scalarObjectCount + dateObjectCount + 5 * N + 2 * externalBeanCount + 4
  );
  // Preamble: CvnCodeGroupId|0|0|HashSet|CvnCodeGroupId|0|0|HashSet|-68|SEP
  const impactoPreamble = () => [
    P.CvnCodeGroupId, 0, 0, P.HashSet, P.CvnCodeGroupId, 0, 0, P.HashSet, impactoBackref, P.SEP,
  ];
  // One row (6 beans). Posición/NumRevistas values are raw ints; note a value of
  // 40 coincides with string-table position 40 — the CvnDoubleId context tells
  // the server it's a number, so we emit the raw integer.
  const impactoRow = () => [
    // Fuente (190): CvnStringId|0|fuenteVal|0|f190|-68|0|Boolean|0
    P.CvnStringId, 0, P.fuenteVal, 0, P.f190, impactoBackref, 0, P.Boolean, 0,
    // Categoría (240): CvnTitleIdBean|0|0|categoriaVal|0|f240|-68|0|Boolean|0
    P.CvnTitleIdBean, 0, 0, P.categoriaVal, 0, P.f240, impactoBackref, 0, P.Boolean, 0,
    // Índice (180): CvnStringId|0|indiceVal|0|f180|-68|0|Boolean|0
    P.CvnStringId, 0, P.indiceVal, 0, P.f180, impactoBackref, 0, P.Boolean, 0,
    // Posición (250): CvnDoubleId|0|Double|<pos>|0|f250|-68|0|Boolean|0
    P.CvnDoubleId, 0, P.Double, Number(jcr.posicion) || 0, 0, P.f250, impactoBackref, 0, P.Boolean, 0,
    // NumRevistas (260): CvnDoubleId|0|Double|<num>|0|f260|-68|0|Boolean|0
    P.CvnDoubleId, 0, P.Double, Number(jcr.numRevistas) || 0, 0, P.f260, impactoBackref, 0, P.Boolean, 0,
    // Dentro25 (330): CvnBooleanId|0|Boolean|<0/1>|0|f330|-68|0|Boolean|0|0|0
    //   (CvnBooleanId carries 2 extra trailing nulls vs the other beans)
    P.CvnBooleanId, 0, P.Boolean, dentro25Val, 0, P.f330, impactoBackref, 0, P.Boolean, 0, 0, 0,
  ];
  // Inter-row separator: f180|0|0|Boolean|0|SEP (the trailing SEP precedes row 2)
  const rowSep = () => [P.f180, 0, 0, P.Boolean, 0, P.SEP];

  ds.push(...impactoPreamble());
  ds.push(...impactoRow());
  ds.push(...rowSep());
  ds.push(...impactoRow());

  // --- Section trailer (with parentCvnId + itemId) ---
  // f180|-1|0|Boolean|0|Integer|<parentCvnId>|SEP|section|0|Integer|<itemId>|Boolean|0
  ds.push(
    P.f180, -1, 0, P.Boolean, 0,
    P.Integer, detail.parentCvnId, P.SEP, P.section, 0,
    P.Integer, itemId, P.Boolean, 0,
  );

  // --- Assemble the full payload ---
  const parts = [
    "7", "0", String(strCount),
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    GWT.SERVICES.DataGridControlService,
    "persistirBeans",
    ...st,
    ...ds.map(String),
  ];
  return parts.join("|") + "|";
}

/**
 * Fetch the RAW detail response body for a publication (getResultadosForEditControl).
 * The parsed getPublicacionDetail drops cvnIds, so direct mode needs the raw body.
 *
 * @param {{cvnNode:string, jsessionid:string}} cookies
 * @param {number} itemId
 * @returns {Promise<string|null>} Raw response body, or null on failure.
 */
export async function getPublicacionDetailRaw({ cvnNode, jsessionid }, itemId) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { ok, status, body } = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getPublicacionDetailPayload(itemId),
  );
  if (!ok) {
    console.error(`Detail RPC failed: HTTP ${status}`);
    return null;
  }
  return body;
}

function impactoSnapshotPath(itemId) {
  return join(
    homedir(),
    ".cvn-cli",
    "persist-payloads",
    `impacto-${itemId}_persistirBeans_1.txt`,
  );
}

/**
 * Check that a browser-produced persist snapshot still represents the detail
 * currently loaded from CVN. The snapshot is rejected if any stable value or
 * persisted scalar id differs, preventing a stale snapshot from overwriting a
 * later manual edit.
 */
export function impactoSnapshotMatchesDetail(payload, detail, itemId) {
  const mismatch = (reason) => {
    if (process.env.CVN_DEBUG_SNAPSHOT) console.warn(`snapshot mismatch: ${reason}`);
    return false;
  };
  const tokens = String(payload || "").split("|");
  const stringCount = Number(tokens[2]);
  if (!Number.isInteger(stringCount) || stringCount < 5) return mismatch("header");
  const strings = tokens.slice(3, 3 + stringCount);
  const data = tokens.slice(3 + stringCount, -1).map(Number);
  if (strings[3] !== "persistirBeans") return mismatch("method");

  const requiredStrings = [
    detail.titulo,
    detail.doi,
    detail.resultadosRelevantes,
    ...detail.autores.flatMap((author) => [
      author.firstFamilyName,
      author.secondFamilyName,
      author.givenName,
      author.firma,
    ]),
  ].filter((value) => value !== null && value !== undefined && value !== "");
  if (!requiredStrings.every((value) => strings.includes(String(value)))) {
    return mismatch("required strings");
  }

  const fieldOccurrence = (code) => {
    const fieldPos = strings.indexOf(code) + 1;
    const separatorPos = strings.indexOf("rO0ABXcEAAAAAA==") + 1;
    if (fieldPos < 1) return -1;
    return data.findIndex(
      (token, offset) =>
        offset >= 8 &&
        token === fieldPos &&
        (data[offset - 1] === separatorPos || data[offset - 1] === 0),
    );
  };
  const fieldValue = (code, numeric = false) => {
    const index = fieldOccurrence(code);
    if (index < 2) return null;
    const raw = data[index - 2];
    if (numeric) return raw;
    return Number.isInteger(raw) && raw > 0 && raw <= strings.length
      ? strings[raw - 1]
      : raw;
  };
  const currentFields = [
    ["060.010.010.010", detail.tipoCodigo],
    ["060.010.010.030", detail.titulo],
    ["060.010.010.050", detail.posicionFirma, true],
    ["060.010.010.060", detail.gradoCodigo],
    ["060.010.010.070", detail.soporteCodigo],
    ["060.010.010.080", detail.volumen],
    ["060.010.010.090", detail.pageStart],
    ["060.010.010.100", detail.editorial],
    ["060.010.010.210", detail.nombrePublicacion],
    ["060.010.010.290", detail.resultadosRelevantes],
    ["060.010.010.300", detail.publicacionRelevante, true],
    ["060.010.010.340", detail.resenas, true],
    ["060.010.010.380", detail.numTotalAutores, true],
    ["060.010.010.390", detail.autorCorrespondencia, true],
    ["060.010.010.400", detail.doi],
  ].filter(([, value]) => value !== null && value !== undefined && value !== "");
  const currentIssns = Array.isArray(detail.issns) && detail.issns.length
    ? detail.issns.map((entry) => String(entry.value))
    : detail.issn
      ? [String(detail.issn)]
      : [];
  const snapshotIssn = fieldValue("060.010.010.160");
  if (
    currentIssns.length &&
    !currentIssns.includes(String(snapshotIssn))
  ) {
    return mismatch("ISSN");
  }
  if (
    !currentFields.every(([code, value, numeric]) =>
      String(fieldValue(code, numeric)) === String(numeric ? Number(value) : value),
    )
  ) {
    return mismatch("scalar fields");
  }

  const date = detail.publicationDate;
  if (date?.type) {
    const fieldPos = strings.indexOf("060.010.010.140") + 1;
    const index = data.indexOf(fieldPos, 11);
    if (fieldPos < 1 || index < 2 || data[index - 2] !== Number(date.year)) {
      return mismatch("date year");
    }
    if (date.type.includes("DateMonthYearId") && data[index - 5] !== Number(date.month)) {
      return mismatch("date month");
    }
    if (date.type.includes("DateDayMonthYearId")) {
      if (
        data[index - 5] !== Number(date.month) ||
        data[index - 8] !== Number(date.day)
      ) {
        return mismatch("date day/month");
      }
    }
  }

  if (!data.includes(itemId) || !data.includes(detail.parentCvnId)) return mismatch("item ids");
  const persistedFieldIds = [
    ["060.010.010.010", detail.tipoCvnId],
    ["060.010.010.030", detail.tituloCvnId],
    ["060.010.010.050", detail.posicionFirmaCvnId],
    ["060.010.010.060", detail.gradoCvnId],
    ["060.010.010.070", detail.soporteCvnId],
    ["060.010.010.080", detail.volumenCvnId],
    [
      "060.010.010.090",
      detail.pageStart !== "" ? detail.paginasCvnId : null,
    ],
    ["060.010.010.100", detail.editorialCvnId],
    ["060.010.010.160", detail.issnCvnId],
    ["060.010.010.210", detail.nombreCvnId],
    ["060.010.010.290", detail.resultadosRelevantesCvnId],
    ["060.010.010.300", detail.publicacionRelevanteCvnId],
    ["060.010.010.340", detail.resenasCvnId],
    ["060.010.010.380", detail.numTotalCvnId],
    ["060.010.010.390", detail.autorCorrespondenciaCvnId],
  ].filter(([, id]) => Number.isInteger(id) && id > 1000);
  const integerPos = strings.indexOf("java.lang.Integer/3438268394") + 1;
  const persistedIdsMatch = persistedFieldIds.every(([code, currentId]) => {
    const index = fieldOccurrence(code);
    if (index < 0) {
      if (process.env.CVN_DEBUG_SNAPSHOT) console.warn(`snapshot missing field id: ${code}`);
      return false;
    }
    const snapshotId =
      data[index + 2] === integerPos && data[index + 3] > 1000
        ? data[index + 3]
        : null;
    // A null request id is valid when this very snapshot added the bean and
    // the fresh detail now contains the server-assigned id.
    const matches = snapshotId === null || snapshotId === currentId;
    if (!matches && process.env.CVN_DEBUG_SNAPSHOT) {
      console.warn(`snapshot field id differs: ${code} ${snapshotId} != ${currentId}`);
    }
    return matches;
  });
  return persistedIdsMatch || mismatch("persisted field ids");
}

/**
 * Update only the six JCR values inside a complete browser-produced
 * persistirBeans graph. All scalar fields, authors, cvnIds and optional blocks
 * remain byte-for-byte unchanged.
 */
export function updateImpactoSnapshotPayload(payload, jcr, itemId) {
  const tokens = String(payload || "").split("|");
  const stringCount = Number(tokens[2]);
  if (!Number.isInteger(stringCount) || stringCount < 5) return null;
  const strings = tokens.slice(3, 3 + stringCount);
  const dataStart = 3 + stringCount;
  const data = tokens.slice(dataStart, -1);
  const pos = (value) => strings.indexOf(value) + 1;
  const fieldPositions = {
    categoria: pos("060.010.010.240"),
    indice: pos("060.010.010.180"),
    posicion: pos("060.010.010.250"),
    numRevistas: pos("060.010.010.260"),
    dentro25: pos("060.010.010.330"),
    section: pos("060.010.010.000"),
  };
  if (Object.values(fieldPositions).some((value) => value < 1)) return null;
  if (!data.includes(String(itemId))) return null;

  const indice =
    jcr.quartile && String(jcr.quartile).toUpperCase() !== "N/A"
      ? `${jcr.indiceImpacto ?? ""} (${jcr.quartile})`
      : String(jcr.indiceImpacto ?? "");

  const replaceReferencedString = (fieldPos, replacement) => {
    let changed = 0;
    for (let i = 0; i < data.length; i++) {
      if (Number(data[i]) !== fieldPos) continue;
      const ref = Number(data[i - 2]);
      if (!Number.isInteger(ref) || ref < 1 || ref > strings.length) continue;
      const old = strings[ref - 1];
      strings[ref - 1] =
        old.includes(" - ") && !replacement.includes(" - ")
          ? `${old.slice(0, old.lastIndexOf(" - ") + 3)}${replacement}`
          : replacement;
      changed += 1;
    }
    return changed;
  };
  const replaceRawValue = (fieldPos, replacement) => {
    let changed = 0;
    for (let i = 0; i < data.length; i++) {
      if (Number(data[i]) !== fieldPos) continue;
      // Value layout for CvnDoubleId/CvnBooleanId is:
      // class | raw value | separator | field code.
      if (i >= 2) {
        data[i - 2] = String(replacement);
        changed += 1;
      }
    }
    return changed;
  };

  const changed = [
    replaceReferencedString(fieldPositions.categoria, String(jcr.categoria || "")),
    replaceReferencedString(fieldPositions.indice, indice),
    replaceRawValue(fieldPositions.posicion, Number(jcr.posicion) || 0),
    replaceRawValue(fieldPositions.numRevistas, Number(jcr.numRevistas) || 0),
    replaceRawValue(fieldPositions.dentro25, jcr.dentro25 ? 1 : 0),
  ];
  if (changed.some((count) => count === 0)) return null;

  return [...tokens.slice(0, 3), ...strings, ...data, ""].join("|");
}

/**
 * Add an "Índice de impacto" (JCR) row to a publication via direct GWT-RPC.
 *
 * Flow: fetch detail → parse (with cvnIds) → build merge payload → persist.
 * Replaces any existing WOS/JCR impacto rows with the new one (idempotent).
 *
 * @param {{cvnNode:string, jsessionid:string}} cookies
 * @param {{itemId:number, jcr:object}} opts
 * @returns {Promise<{ok:boolean}>}
 */
export async function addImpactoDirect({ cvnNode, jsessionid }, { itemId, jcr }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return { ok: false };
  }

  // 1. Fetch + parse the current detail (needs cvnIds for the merge).
  console.log(`  📄 Fetching detail for itemId ${itemId}...`);
  const rawBody = await getPublicacionDetailRaw({ cvnNode, jsessionid }, itemId);
  if (!rawBody || !rawBody.startsWith("//OK")) {
    console.error("  ❌ Could not fetch publication detail.");
    return { ok: false };
  }
  const detail = parsePublicacionDetailForMerge(rawBody);
  if (!detail || !detail.parentCvnId) {
    console.error("  ❌ Could not parse publication detail for merge.");
    return { ok: false };
  }

  // This hand-built payload only knows how to round-trip the publication's
  // base fields, identifiers, authors, date, Resultados relevantes and JCR.
  // Refuse the direct write when other populated optional blocks are present;
  // omitting them would silently delete user data. Browser mode loads and
  // serializes the complete bean graph and is therefore the safe fallback.
  const displayDetail = parsePublicacionDetailResponse(rawBody) || {};
  const unsupportedFields = [
    ["citas", "Citas"],
    ["tipoOtros", "Tipo de producción, otros"],
    ["depositoLegal", "Depósito legal"],
    ["coleccion", "Colección"],
    ["url", "URL"],
    ["ciudadPublicacion", "Ciudad de publicación"],
    ["paisPublicacion", "País de publicación"],
    ["regionPublicacion", "C. Autón./Reg. de publicación"],
    ["traducciones", "Traducciones"],
  ]
    .filter(([key]) => {
      const value = displayDetail[key];
      return value !== null && value !== undefined && value !== "";
    })
    .map(([, label]) => label);
  // 2. Prefer a complete browser-produced graph snapshot for records with an
  // existing JCR or optional beans. This preserves persisted sub-bean ids and
  // every field the hand-built serializer does not yet understand.
  const snapshotFile = impactoSnapshotPath(itemId);
  let payload = null;
  if (existsSync(snapshotFile)) {
    const snapshot = readFileSync(snapshotFile, "utf8");
    if (impactoSnapshotMatchesDetail(snapshot, detail, itemId)) {
      payload = updateImpactoSnapshotPayload(snapshot, jcr, itemId);
      if (payload) console.log("  ♻️  Reusing validated full-record snapshot.");
    } else {
      console.warn("  ⚠️  Ignoring stale full-record snapshot.");
    }
  }
  if (!payload && unsupportedFields.length) {
    console.error(
      "  ❌ Direct merge cancelled to preserve unsupported populated fields: " +
        `${unsupportedFields.join(", ")}.\n` +
        "     Retry without --direct so the complete CVN form is preserved.",
    );
    return { ok: false, requiresBrowser: true, unsupportedFields };
  }
  const ambiguousBooleans = [
    [detail.publicacionRelevanteCvnId, detail.publicacionRelevante, "Publicación relevante"],
    [detail.autorCorrespondenciaCvnId, detail.autorCorrespondencia, "Autor de correspondencia"],
  ]
    .filter(([id, value]) => Number.isInteger(id) && id > 1000 && value == null)
    .map(([, , label]) => label);
  if (!payload && ambiguousBooleans.length) {
    console.error(
      "  ❌ Direct merge needs a full-record snapshot to preserve ambiguous " +
        `boolean back-references: ${ambiguousBooleans.join(", ")}.`,
    );
    return {
      ok: false,
      requiresBrowser: true,
      unsupportedFields: ambiguousBooleans,
    };
  }
  if (!payload && (detail.impacto || detail.resenasCvnId)) {
    console.error(
      "  ❌ Direct merge needs a fresh full-record snapshot for this complex record.\n" +
        "     Retry without --direct once; subsequent updates can be direct.",
    );
    return {
      ok: false,
      requiresBrowser: true,
      unsupportedFields: ["persisted JCR graph"],
    };
  }
  if (!payload) payload = buildPersistirImpactoPayload(detail, jcr, itemId);
  console.log(
    `  Payload: ${payload.length} chars, ${payload.split("|").length} tokens ` +
      `(${detail.autores.length} authors)`,
  );

  // 3. Persist.
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    payload,
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    return { ok: false };
  }
  if (body.startsWith("//OK")) {
    console.log("  ✅ persistirBeans response: OK");
    return { ok: true };
  }
  if (body.startsWith("//EX")) {
    console.error(`  ❌ Server error: ${body.slice(0, 300)}`);
    return { ok: false, error: body.slice(0, 300) };
  }
  console.error(`  ❌ Unexpected response: ${body.slice(0, 200)}`);
  return { ok: false };
}

// --- Citas (Google Scholar citations) — direct merge ---
//
// The Citas row is embedded in the publication's full persistirBeans (same as
// Índice de impacto). The direct path MERGES: fetch detail → rebuild bean graph
// → append Citas sub-beans → persist.
//
// Citas field codes (captured live 2026-06-28):
//   060.010.010.320  Fuente de citas  (CvnStringId, value="OTHERS")
//   060.010.010.370  Otros            (CvnStringId, value="Google Scholar")
//   060.010.010.310  Citas count      (CvnDoubleId, value=raw number)

/** Fuente de citas dropdown code for "Otros". */
const CITAS_FUENTE_OTROS = "OTHERS";
/** The free-text value for the Otros field. */
const CITAS_OTROS_TEXT = "Google Scholar";

/**
 * Impacto bean-type class strings, keyed by the short name used in
 * detail.impacto.beans[].type. Used by buildPersistirCitasPayload to look up
 * the full type signature when rebuilding the persisted impacto sub-block.
 */
const IMPACTO_TYPE_CLASS = {
  CvnStringId: "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168",
  CvnDoubleId: "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761",
  CvnTitleIdBean: "es.fecyt.cvn.codes.idBeans.beans.CvnTitleIdBean/1458010096",
  CvnBooleanId: "es.fecyt.cvn.codes.idBeans.beans.CvnBooleanId/3774861023",
};

/**
 * Add a Citas row to a publication via direct GWT-RPC.
 *
 * Flow: fetch detail → parse (with cvnIds) → build merge payload with Citas
 * beans appended → persist. Replaces any existing Citas rows.
 *
 * @param {{cvnNode:string, jsessionid:string}} cookies
 * @param {{itemId:number, count:number}} opts
 * @returns {Promise<{ok:boolean}>}
 */
export async function addCitasDirect({ cvnNode, jsessionid }, { itemId, count }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });
  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return { ok: false };
  }

  // 1. Fetch + parse the current detail (needs cvnIds for the merge).
  console.log(`  📄 Fetching detail for itemId ${itemId}...`);
  const rawBody = await getPublicacionDetailRaw({ cvnNode, jsessionid }, itemId);
  if (!rawBody || !rawBody.startsWith("//OK")) {
    console.error("  ❌ Could not fetch publication detail.");
    return { ok: false };
  }
  const detail = parsePublicacionDetailForMerge(rawBody);
  if (!detail || !detail.parentCvnId) {
    console.error("  ❌ Could not parse publication detail for merge.");
    return { ok: false };
  }

  // 2. Build the merge payload with Citas beans appended.
  const payload = buildPersistirCitasPayload(detail, count, itemId);
  console.log(
    `  Payload: ${payload.length} chars, ${payload.split("|").length} tokens ` +
      `(${detail.autores.length} authors)`,
  );

  // 3. Persist.
  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    payload,
  );
  if (!ok) {
    if (status === 403) console.error("Session expired.");
    else console.error(`RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    return { ok: false };
  }
  if (body.startsWith("//OK")) {
    console.log("  ✅ persistirBeans response: OK");
    return { ok: true };
  }
  if (body.startsWith("//EX")) {
    console.error(`  ❌ Server error: ${body.slice(0, 300)}`);
    return { ok: false, error: body.slice(0, 300) };
  }
  console.error(`  ❌ Unexpected response: ${body.slice(0, 200)}`);
  return { ok: false };
}

/**
 * Build the persistirBeans payload for a publication with an added Citas row.
 *
 * Reproduces the exact structure of a live capture (verified byte-exact against
 * captures/citas_persistirBeans_1.txt). Key insight (diagnosed by Claude Opus):
 * a **server-persisted** sub-bean collection (existing impacto) serializes as
 * **3 copies** (persisted `-70`+cvnIds, echo `-70`, grid-cache `-68`), whereas a
 * **freshly-added** collection (the new Citas row) serializes as **2 copies**.
 *
 * @param {object} detail - Output of parsePublicacionDetailForMerge. Must include
 *   `detail.impacto = { containerCvnId, beans: [{field, type, value, cvnId}] }`
 *   when the publication has an existing Índice de impacto.
 * @param {number} count  - Google Scholar citation count
 * @param {number} itemId - The publication's item ID
 * @returns {string} GWT-RPC payload string
 */
export function buildPersistirCitasPayload(detail, count, itemId) {
  const N = detail.autores.length;

  // --- String table builder (with dedup, matching GWT's deduplicated pool) ---
  const st = [];
  const pos = {};
  const byValue = {};
  let pi = 0;
  const add = (name, value) => {
    pi += 1;
    pos[name] = pi + 4;
    st.push(value);
    if (!(value in byValue)) byValue[value] = pos[name];
    return pos[name];
  };
  const reuse = (name, value) => {
    if (value in byValue) {
      pos[name] = byValue[value];
      return pos[name];
    }
    return add(name, value);
  };

  // ---- Base publication beans (unchanged from the working impacto builder) ----
  add("CvnItemIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022");
  add("SEP", "rO0ABXcEAAAAAA==");
  add("HashSet", "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502");
  add("CvnStringId", "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168");
  add("gradoVal", String(detail.gradoCodigo || "070"));
  add("f060", "060.010.010.060");
  add("Integer", "java.lang.Integer/3438268394");
  add("Boolean", "java.lang.Boolean/476441737");
  add("CvnVolumeIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnVolumeIdBean/2561627846");
  add("empty", "");
  add("volumenVal", String(detail.volumen || ""));
  add("f080", "060.010.010.080");
  add("CvnPageIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnPageIdBean/3166404523");
  add("pageStart", String(detail.pageStart || ""));
  add("f090", "060.010.010.090");
  add("CvnDoubleId", "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761");
  add("Double", "java.lang.Double/858496421");
  add("f050", "060.010.010.050");
  add("nombreVal", String(detail.nombrePublicacion || ""));
  add("f210", "060.010.010.210");
  add("soporteVal", String(detail.soporteCodigo || "057"));
  add("f070", "060.010.010.070");
  add("editorialVal", String(detail.editorial || ""));
  add("f100", "060.010.010.100");
  add("f380", "060.010.010.380");
  add("tituloVal", String(detail.titulo || ""));
  add("f030", "060.010.010.030");
  add("tipoVal", String(detail.tipoCodigo || "020"));
  add("f010", "060.010.010.010");
  add("CvnDateMonthYearId", "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615");
  add("f140", "060.010.010.140");
  add("CvnAuthorIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnAuthorIdBean/907127844");
  add("CvnFamilyNameIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnFamilyNameIdBean/3486228892");
  reuse("a1Family", String(detail.autores[0]?.firstFamilyName || ""));
  add("f040", "060.010.010.040");
  reuse("a1Given", String(detail.autores[0]?.givenName || ""));
  reuse("a1Firma", String(detail.autores[0]?.firma || ""));
  for (let i = 1; i < N; i++) {
    reuse(`a${i + 1}Family`, String(detail.autores[i]?.firstFamilyName || ""));
    reuse(`a${i + 1}Given`, String(detail.autores[i]?.givenName || ""));
    reuse(`a${i + 1}Firma`, String(detail.autores[i]?.firma || ""));
  }
  add("CvnExternalPKIdBean", "es.fecyt.cvn.codes.idBeans.beans.CvnExternalPKIdBean/1597791019");
  add("doiTipo", "040");
  add("doiVal", String(detail.doi || ""));
  add("f400", "060.010.010.400");

  // ---- Impacto string-table entries (CAPTURE ORDER) ----
  // The persisted impacto inner-collection preamble references CvnCodeGroupId
  // then java.util.HashSet/3273092938 (these come BEFORE the per-bean strings).
  // Each bean then contributes, in order: [type if new], [value if new string], [field].
  const imp = detail.impacto;
  const impBeanPos = [];
  if (imp) {
    add("CvnCodeGroupId", "es.fecyt.cvn.codes.idBeans.beans.CvnCodeGroupId/487567415");
    add("javaHashSet", "java.util.HashSet/3273092938");
    imp.beans.forEach((b, k) => {
      reuse(`impType${k}`, IMPACTO_TYPE_CLASS[b.type]);
      let valuePos = null;
      if (b.type === "CvnStringId" || b.type === "CvnTitleIdBean") {
        valuePos = reuse(`impVal${k}`, String(b.value));
      }
      const fieldPos = reuse(`impField${k}`, b.field);
      impBeanPos.push({ type: b.type, valuePos, fieldPos });
    });
  }

  // ---- Citas string-table entries ----
  add("fuenteCitasVal", CITAS_FUENTE_OTROS);
  add("f320", "060.010.010.320");
  add("otrosVal", CITAS_OTROS_TEXT);
  add("f370", "060.010.010.370");
  add("f310", "060.010.010.310");
  add("section", "060.010.010.000");

  const strCount = 4 + st.length;
  const P = pos;
  const ds = [];

  // ---- Params trailer + base bean graph (unchanged & already correct) ----
  ds.push(1, 2, 3, 4, 1, 5, 5, P.SEP);
  // The "size" slot is the f090 string-ref, reproduced verbatim from the capture.
  // Scalar bean cvnId tails: use scalarIdTail() so a field the publication
  // never stored (cvnId=null, e.g. grado/posicionFirma/numTotal) is emitted as
  // freshly-added (0|Boolean|0) instead of leaking a literal `null` (→ HTTP 500).
  ds.push(P.HashSet, -1, P.f090, P.CvnStringId, P.SEP, P.gradoVal, P.SEP, P.f060);
  ds.push(-1, ...scalarIdTail(P, detail.gradoCvnId));
  ds.push(P.CvnVolumeIdBean, P.SEP, P.empty, P.volumenVal, P.SEP, P.f080, -1, ...scalarIdTail(P, detail.volumenCvnId));
  ds.push(P.CvnPageIdBean, P.SEP, P.empty, P.pageStart, P.SEP, P.f090, -1, ...scalarIdTail(P, detail.paginasCvnId));
  ds.push(P.CvnDoubleId, P.SEP, P.Double, Number(detail.posicionFirma) || 1, P.SEP, P.f050, -1, ...scalarIdTail(P, detail.posicionFirmaCvnId));
  ds.push(P.CvnStringId, P.SEP, P.nombreVal, P.SEP, P.f210, -1, ...scalarIdTail(P, detail.nombreCvnId));
  ds.push(P.CvnStringId, P.SEP, P.soporteVal, P.SEP, P.f070, -1, ...scalarIdTail(P, detail.soporteCvnId));
  ds.push(P.CvnStringId, P.SEP, P.editorialVal, P.SEP, P.f100, -1, ...scalarIdTail(P, detail.editorialCvnId));
  ds.push(P.CvnDoubleId, P.SEP, P.Double, Number(detail.numTotalAutores) || N, P.SEP, P.f380, -1, ...scalarIdTail(P, detail.numTotalCvnId));
  ds.push(P.CvnStringId, P.SEP, P.tituloVal, P.SEP, P.f030, -1, ...scalarIdTail(P, detail.tituloCvnId));
  ds.push(P.CvnStringId, P.SEP, P.tipoVal, P.SEP, P.f010, -1, ...scalarIdTail(P, detail.tipoCvnId));
  ds.push(P.CvnDateMonthYearId, 0, P.Integer, P.SEP, 0, P.Integer, Number(detail.year) || 0, 0, P.f140, -1, 0, P.Boolean, 0);
  for (let i = 0; i < N; i++) {
    const a = detail.autores[i];
    const fam = i === 0 ? P.a1Family : P[`a${i + 1}Family`];
    const giv = i === 0 ? P.a1Given : P[`a${i + 1}Given`];
    const fir = i === 0 ? P.a1Firma : P[`a${i + 1}Firma`];
    ds.push(P.CvnAuthorIdBean, 0, P.CvnFamilyNameIdBean, 0, fam, P.empty, 0, P.f040, 0, 0, P.Boolean, 0, giv, fir, P.Integer, a.order, 0, P.f040, -1, 0, P.Boolean, 0);
  }
  ds.push(P.CvnExternalPKIdBean, 0, P.empty, P.doiTipo, P.doiVal, 0, P.f400, -1, 0, P.Boolean, 0);

  // ================= EXISTING IMPACTO (PERSISTED) — 3 serialized copies ========
  // A loaded sub-bean collection serializes 3x: persisted (-70 + cvnIds),
  // echo (-70, nulls), grid-cache (-68, nulls). A freshly-added one serializes 2x.
  if (imp) {
    const f180 = findImpactoFieldPos(imp, impBeanPos, "060.010.010.180");

    // Resolve the type ref per bean (CvnTitleIdBean/CvnBooleanId need their own slot).
    imp.beans.forEach((b, k) => {
      impBeanPos[k].typeRef =
        b.type === "CvnTitleIdBean" || b.type === "CvnBooleanId"
          ? P[`impType${k}`]
          : b.type === "CvnDoubleId"
          ? P.CvnDoubleId
          : P.CvnStringId;
    });

    // Per-bean token emitter. `sep` = value-slot filler (SEP for copy1, 0 for 2/3).
    // `ref` = inter-bean back-ref (-70 for copies 1&2, -68 for copy3).
    // `tail` = tokens after the field code (cvnId-bearing for copy1, plain for 2/3).
    const beanTokens = (b, bp, sep, ref, tail) => {
      const out = [];
      if (b.type === "CvnStringId") {
        out.push(P.CvnStringId, sep, bp.valuePos, sep, bp.fieldPos);
      } else if (b.type === "CvnTitleIdBean") {
        out.push(bp.typeRef, sep, 0, bp.valuePos, sep, bp.fieldPos);
      } else if (b.type === "CvnDoubleId") {
        out.push(P.CvnDoubleId, sep, P.Double, Number(b.value) || 0, sep, bp.fieldPos);
      } else if (b.type === "CvnBooleanId") {
        out.push(bp.typeRef, sep, P.Boolean, Number(b.value) ? 1 : 0, sep, bp.fieldPos);
      }
      out.push(ref, ...tail);
      return out;
    };

    // Preamble: CvnCodeGroupId 0 0 HashSet (x2) CvnCodeGroupId SEP SEP javaHashSet SEP
    ds.push(P.CvnCodeGroupId, 0, 0, P.HashSet, P.CvnCodeGroupId, 0, 0, P.HashSet, P.CvnCodeGroupId, P.SEP, P.SEP, P.javaHashSet, P.SEP);

    // Copy 1 — persisted: SEP fillers, -70, per-bean Integer+cvnId tail.
    imp.beans.forEach((b, k) => {
      ds.push(...beanTokens(b, impBeanPos[k], P.SEP, -70, [P.Integer, b.cvnId, P.Boolean, 0]));
    });
    ds.push(0, P.SEP, f180, -1, P.Integer, imp.containerCvnId, P.Boolean, 0);

    // Copy 2 — null fillers, -70, no cvnId. (preceded by one SEP)
    ds.push(P.SEP);
    imp.beans.forEach((b, k) => {
      ds.push(...beanTokens(b, impBeanPos[k], 0, -70, [0, P.Boolean, 0]));
    });
    ds.push(0, 0, f180, 0, 0, P.Boolean, 0);

    // Copy 3 — null fillers, -68, no cvnId. (preceded by one SEP)
    ds.push(P.SEP);
    imp.beans.forEach((b, k) => {
      ds.push(...beanTokens(b, impBeanPos[k], 0, -68, [0, P.Boolean, 0]));
    });
    ds.push(0, 0, f180, -1, 0, P.Boolean, 0);
  }

  // ===================== NEW CITAS ROW — 2 serialized copies ===================
  // Preamble: CvnCodeGroupId 0 0 HashSet (x2) -129 <serviceRef=3>
  // The `3` is string-table slot 3 (service interface), used as a graph back-ref.
  const SERVICE_REF = 3;
  const citasRow = (sep) => [
    P.CvnStringId, 0, P.fuenteCitasVal, 0, P.f320, sep, 0, P.Boolean, 0,
    P.CvnStringId, 0, P.otrosVal, 0, P.f370, sep, 0, P.Boolean, 0,
    P.CvnDoubleId, 0, P.Double, Number(count) || 0, 0, P.f310, sep, 0, P.Boolean, 0,
  ];

  ds.push(P.CvnCodeGroupId, 0, 0, P.HashSet, P.CvnCodeGroupId, 0, 0, P.HashSet, -129, SERVICE_REF);
  ds.push(...citasRow(-129));
  ds.push(0, 0, P.f310, 0, 0, P.Boolean, 0); // copy1 trailer
  ds.push(SERVICE_REF); // separator before copy2
  ds.push(...citasRow(-129));
  ds.push(0, 0, P.f310, -1, 0, P.Boolean, 0); // copy2 trailer

  // ---- Section trailer (parentCvnId + itemId) ----
  ds.push(P.Integer, detail.parentCvnId, P.SEP, P.section, 0, P.Integer, itemId, P.Boolean, 0);

  // --- Assemble ---
  const parts = [
    "7", "0", String(strCount),
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    GWT.SERVICES.DataGridControlService,
    "persistirBeans",
    ...st,
    ...ds.map(String),
  ];
  return parts.join("|") + "|";
}

/** Find the string-table position of a given impacto field code. */
function findImpactoFieldPos(imp, impBeanPos, field) {
  const k = imp.beans.findIndex((b) => b.field === field);
  return k >= 0 ? impBeanPos[k].fieldPos : 0;
}

// --- Add publication (direct RPC) ---

/**
 * Build the GWT-RPC persistirBeans payload for a new publication. *

/**
 * Build the GWT-RPC persistirBeans payload for a new publication. *
 * Reverse-engineered from captured browser traffic.
 * String table layout (fixed order, 1-indexed):
 *   [1] CvnItemIdBean/947993022
 *   [2] AutoPersistantHashSet/194899502
 *   [3] CvnStringId/2799280168
 *   [4] tipo code (e.g. "020")
 *   [5] param type: "060.010.010.010" (used by params, NOT a field code)
 *   [6] java.lang.Boolean/476441737
 *   [7] CvnDateMonthYearId/772010615
 *   [8] java.lang.Integer/3438268394
 *   [9] field code for tipo: "060.010.010.140"
 *   [10] titulo value
 *   [11] field code for titulo: "060.010.010.030"
 *   [12] soporte code (e.g. "057")
 *   [13] field code for soporte: "060.010.010.070"
 *   [14] nombrePublicacion value
 *   [15] field code for nombre: "060.010.010.210"
 *   [16] editorial value
 *   [17] field code for editorial: "060.010.010.100"
 *   [18] CvnVolumeIdBean/2561627846
 *   [19] empty string
 *   [20] volumen value
 *   [21] field code for volumen: "060.010.010.080"
 *   [22] CvnPageIdBean/3166404523
 *   [23] page start value
 *   [24] field code for pages: "060.010.010.090"
 *   [25] section code: "060.010.010.000"
 *   [26-29] "1","2","3","4" (autores bean field values)
 */
function buildPersistirBeansPayload(meta) {
  const {
    tipoCodigo = "020",
    titulo = "",
    soporteCodigo = "057",
    nombrePublicacion = "",
    editorial = "",
    volumen = "",
    paginas = "",
    fecha = "",
  } = meta;

  // Parse either "MM/YYYY" or "DD/MM/YYYY". CvnDateMonthYearId stores
  // month/year precision, so for a full date retain its actual month.
  const dateMatch = String(fecha).match(/(\d{1,2})\/(\d{4})/);
  const month = dateMatch ? parseInt(dateMatch[1]) : 0;
  const year = dateMatch ? parseInt(dateMatch[2]) : 0;

  // Parse pages
  const pageParts = String(paginas || "").split("-");
  const pageStart = pageParts[0] || "";

  // String table — EXACT order matching captured payload.
  // 29 entries, 1-indexed (st[0] is null padding).
  const st = [
    null, // [0] unused
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022", // [1]
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502", // [2]
    "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168", // [3]
    tipoCodigo, // [4]
    "060.010.010.010", // [5] param type
    "java.lang.Boolean/476441737", // [6]
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615", // [7]
    "java.lang.Integer/3438268394", // [8]
    "060.010.010.140", // [9] field: tipo
    titulo, // [10]
    "060.010.010.030", // [11] field: titulo
    soporteCodigo, // [12]
    "060.010.010.070", // [13] field: soporte
    nombrePublicacion, // [14]
    "060.010.010.210", // [15] field: nombre
    editorial, // [16]
    "060.010.010.100", // [17] field: editorial
    "es.fecyt.cvn.codes.idBeans.beans.CvnVolumeIdBean/2561627846", // [18]
    "", // [19] empty
    volumen || "", // [20]
    "060.010.010.080", // [21] field: volumen
    "es.fecyt.cvn.codes.idBeans.beans.CvnPageIdBean/3166404523", // [22]
    pageStart, // [23]
    "060.010.010.090", // [24] field: autores
    "060.010.010.000", // [25] section
    "1", // [26] autores placeholder
    "2", // [27] autores placeholder
    "3", // [28] autores placeholder
    "4", // [29] autores placeholder
  ];

  // Authors: the autores field (060.010.010.090) currently uses placeholder
  // values "1","2","3","4" at st[26-29]. To include actual author data,
  // we'd need CvnAuthorBean type markers — but the server validates the exact
  // string table size (29 entries). For now, keep the original structure.
  // Authors are filled via browser mode in publications-add.js.
  const strCount = 29; // must match the exact captured format

  // Data stream — exact match to captured payload structure
  // For autores with N authors, each author adds a group of tokens:
  //   AUTHOR_TYPE|NULL|FIELD(autores)|FIRMA|NULL|NOMBRE|APELLIDO1|NULL|APELLIDO2|BACKREF|NULL|TITLE|NULL
  // But since we don't know the exact CvnAuthorBean serialization,
  // we use the original structure for now (no author data) and rely on
  // the browser mode for author filling.
  const dataStream = [
    // Preamble: 6|-1|8|7|0|8|0
    6,
    -1,
    8,
    7,
    0,
    8,
    0,
    // Field 1 (tipo): 9|-1|0|10|0|11|0
    9,
    -1,
    0,
    10,
    0,
    11,
    0,
    // Field 2 (date): 12|6|0|12|{year}|0|13
    12,
    month,
    0,
    12,
    year,
    0,
    13,
    // Field 3 (titulo): -1|0|10|0|7|0
    -1,
    0,
    10,
    0,
    7,
    0,
    // Field 4 (soporte): 14|0|15|-1|0|10|0
    14,
    0,
    15,
    -1,
    0,
    10,
    0,
    // Field 5 (nombre): 7|0|16|0|17|-1|0|10|0
    7,
    0,
    16,
    0,
    17,
    -1,
    0,
    10,
    0,
    // Field 6 (editorial): 7|0|18|0|19|-1|0|10|0
    7,
    0,
    18,
    0,
    19,
    -1,
    0,
    10,
    0,
    // Field 7 (volumen): 7|0|20|0|21|-1|0|10|0
    7,
    0,
    20,
    0,
    21,
    -1,
    0,
    10,
    0,
    // Field 8 (pages bean): 22|0|23|24|0|25|-1|0|10|0
    22,
    0,
    23,
    24,
    0,
    25,
    -1,
    0,
    10,
    0,
    // Field 9 (autores): original 4-value placeholder
    26,
    0,
    23,
    27,
    0,
    28,
    -1,
    0,
    10,
    0,
    // Section: 0|0|25|0|0|10|0
    0,
    0,
    25,
    0,
    0,
    10,
    0,
  ];

  // Build full payload — skip st[0] (null padding)
  const parts = [
    "7",
    "0",
    String(strCount),
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    "es.fecyt.cvn.editor.presentacion.DataGridControl.client.DataGridControlService",
    "persistirBeans",
    ...st.slice(1), // skip null at [0], entries 1-29
    "1",
    "5",
    "5",
    "0",
    ...dataStream.map(String),
  ];

  return parts.join("|") + "|";
}

/**
 * Build a persistirBeans payload WITH author data.
 *
 * Based on a real captured payload from the CVN browser editor (2026-06-23).
 * The string table extends to 33 + 6*N entries (where N = number of authors),
 * replacing the 4 placeholder entries [26-29] with CvnAuthorIdBean types.
 *
 * After all authors, 3 extra beans are emitted (inside the same HashSet):
 *   - Posición de firma    (CvnDoubleId, field 060.010.010.050) → value = posicionFirma
 *   - Nº total de autores  (CvnDoubleId, field 060.010.010.380) → value = N
 *   - Grado de contribución (CvnStringId, field 060.010.010.060) → value = gradoCodigo ("070" = first option)
 *
 * Then K identifier beans (CvnExternalPKIdBean, field 060.010.010.400) — one per
 * identifier (e.g. DOI). Each carries a tipo code ("040" = DOI) and the value.
 *
 * Collection size = 8 fixed metadata + N authors + 3 extra + K identifiers = N + 11 + K.
 *
 * @param {object} meta - Publication metadata (incl. posicionFirma, gradoCodigo)
 * @param {Array} autores - Array of {nombre, apellido1, apellido2, firma, posicion}
 * @param {Array} [identificadores=[]] - Array of {tipoCodigo, valor} (e.g. {tipoCodigo:"040", valor:"10.x/yy"})
 * @returns {string} GWT-RPC payload string
 */
export function buildPersistirBeansPayloadWithAuthors(
  meta,
  autores,
  identificadores = [],
) {
  const {
    tipoCodigo = "020",
    titulo = "",
    soporteCodigo = "057",
    nombrePublicacion = "",
    editorial = "",
    volumen = "",
    paginas = "",
    fecha = "",
    posicionFirma = 1,
    gradoCodigo = "070",
  } = meta;

  // Normalize identifiers: each { tipo, valor } → { tipoCodigo, valor }
  // tipo defaults to "040" (DOI). Accept either "tipoCodigo" or "tipo" keys.
  const normIds = identificadores.map((id) => ({
    tipoCodigo: id.tipoCodigo || id.tipo || "040",
    valor: id.valor || "",
  }));
  const normIssns = [
    ...(Array.isArray(meta.issns) ? meta.issns : []),
    ...(meta.issn ? [meta.issn] : []),
  ]
    .map((value) => String(value).trim().toUpperCase())
    .filter((value, index, all) => value && all.indexOf(value) === index)
    .slice(0, 1);

  const dateMatch = String(fecha).match(/(\d{1,2})\/(\d{4})/);
  const month = dateMatch ? parseInt(dateMatch[1]) : 0;
  const year = dateMatch ? parseInt(dateMatch[2]) : 0;
  const pageParts = String(paginas || "").split("-");
  const pageStart = pageParts[0] || "";

  const N = autores.length;
  // Sort by posicion (ascending)
  const sorted = [...autores].sort(
    (a, b) => (a.posicion || 0) - (b.posicion || 0),
  );

  // Author string helpers: skip string-table entry if value is empty (reuse [19]="")
  const authorFields = []; // [{firstFamilyName, givenName, signature}, ...]
  for (const a of sorted) {
    const ffn = a.apellido1 || "";
    const gn = a.nombre || "";
    const sig = a.firma || "";
    authorFields.push({ firstFamilyName: ffn, givenName: gn, signature: sig });
  }

  // Build string table — MUST match captured format exactly.
  // Layout (st indices, 1-based):
  //   [1-22]: Base types + field codes + values through CvnPageIdBean
  //   [23]:   pageStart (NOT empty! empty is at [19])
  //   [24]:   "060.010.010.090" (field: pages/autores)
  //   [25]:   CvnAuthorIdBean/907127844
  //   [26]:   CvnFamilyNameIdBean/3486228892
  //   Author 1: firstFamilyName [27], fieldCode "060.010.010.040" [28],
  //             givenName [29], signature [30]
  //   Author 2..N: firstFamilyName, givenName, (signature only if non-empty)
  //   After authors: CvnDoubleId, Double, "060.010.010.380", section code

  const st = [
    null, // [0] unused
    // Base [1-22] — same as no-authors through CvnPageIdBean
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022", // [1]
    "es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502", // [2]
    "es.fecyt.cvn.codes.idBeans.beans.CvnStringId/2799280168", // [3]
    tipoCodigo, // [4]
    "060.010.010.010", // [5]
    "java.lang.Boolean/476441737", // [6]
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615", // [7]
    "java.lang.Integer/3438268394", // [8]
    "060.010.010.140", // [9]
    titulo, // [10]
    "060.010.010.030", // [11]
    soporteCodigo, // [12]
    "060.010.010.070", // [13]
    nombrePublicacion, // [14]
    "060.010.010.210", // [15]
    editorial, // [16]
    "060.010.010.100", // [17]
    "es.fecyt.cvn.codes.idBeans.beans.CvnVolumeIdBean/2561627846", // [18]
    "", // [19] empty (reuse: 2ndFamilyName, empty signature)
    volumen || "", // [20]
    "060.010.010.080", // [21]
    "es.fecyt.cvn.codes.idBeans.beans.CvnPageIdBean/3166404523", // [22]
    // Pages completion + author types [23-26]
    pageStart, // [23] pageStart (NOT empty!)
    "060.010.010.090", // [24] field: pages/autores
    "es.fecyt.cvn.codes.idBeans.beans.CvnAuthorIdBean/907127844", // [25]
    "es.fecyt.cvn.codes.idBeans.beans.CvnFamilyNameIdBean/3486228892", // [26]
    // Author 1 special: field code appears AFTER firstFamilyName
    authorFields[0].firstFamilyName, // [27]
    "060.010.010.040", // [28] shared field code
    authorFields[0].givenName, // [29]
    ...(authorFields[0].signature ? [authorFields[0].signature] : []), // [30] optional
    // Authors 2..N
    ...authorFields
      .slice(1)
      .flatMap((a) => [
        a.firstFamilyName,
        a.givenName,
        ...(a.signature ? [a.signature] : []),
      ]),
    // Shared finishing entries — 3 beans after authors:
    //   1. Posición de firma    (CvnDoubleId, field 060.010.010.050)
    //   2. Nº total de autores  (CvnDoubleId, field 060.010.010.380)
    //   3. Grado de contribución (CvnStringId, field 060.010.010.060, value "070")
    "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761", // CvnDoubleId type
    "java.lang.Double/858496421", // Double class
    "060.010.010.050", // Posición de firma field code
    "060.010.010.380", // Nº total de autores field code
    gradoCodigo || "070", // Grado de contribución value (070 = first option)
    "060.010.010.060", // Grado de contribución field code
    // Identifier beans (one per identifier) — CvnExternalPKIdBean:
    //   type marker + tipo code (e.g. "040"=DOI) + value + field code "060.010.010.400"
    ...(normIds.length
      ? normIds.flatMap((id) => [
          "es.fecyt.cvn.codes.idBeans.beans.CvnExternalPKIdBean/1597791019",
          id.tipoCodigo || "040", // Tipo identificador (040 = DOI)
          id.valor, // the identifier value (e.g. the DOI)
        ])
      : []),
    ...(normIds.length ? ["060.010.010.400"] : []), // Identifier section field code (shared)
    // ISBN/ISSN beans use the same external-PK type, but subtype "010" and
    // the dedicated ISBN/ISSN field 060.010.010.160.
    ...(normIssns.length
      ? normIssns.flatMap((value) => [
          "es.fecyt.cvn.codes.idBeans.beans.CvnExternalPKIdBean/1597791019",
          "010",
          value,
        ])
      : []),
    ...(normIssns.length ? ["060.010.010.160"] : []),
    "060.010.010.000", // section code
  ];

  // Compute string count: st entries (excluding null at [0]) + 4 built-in
  const additionalEntries = st.length - 1; // exclude null padding
  const strCount = 4 + additionalEntries;

  // --- Token position constants in the FULL string table (st index + 4) ---
  // Built-in positions: 1=MODULE_BASE, 2=STRONG_NAME, 3=SERVICE, 4=METHOD
  // st[1] → pos 5, st[2] → pos 6, etc.
  const P = (stIdx) => stIdx + 4;
  const POS_EMPTY = P(19); // empty string for missing fields
  const POS_BOOLEAN = P(6); // java.lang.Boolean
  const POS_INTEGER = P(8); // java.lang.Integer
  const POS_AUTHOR_TYPE = P(25); // CvnAuthorIdBean
  const POS_FAMILY_TYPE = P(26); // CvnFamilyNameIdBean
  const POS_FIELD_CODE = P(28); // "060.010.010.040" (shared, after A1's firstFamilyName)

  // Calculate positions of finishing entries
  // After st[28], author 1 has givenName [29] + optional signature, then A2+
  let tailBase = 29; // st[29] = A1 givenName (first item after shared fieldCode at [28])
  tailBase++; // consume A1 givenName (always present)
  if (authorFields[0].signature) tailBase++; // consume A1 signature if present
  // Authors 2..N
  for (let i = 1; i < N; i++) {
    tailBase += 2; // firstFamilyName + givenName
    if (authorFields[i].signature) tailBase++; // +1 if signature present
  }
  const POS_DOUBLE_TYPE = P(tailBase); // CvnDoubleId
  const POS_DOUBLE_CLASS = P(tailBase + 1); // java.lang.Double
  const POS_POSICION_FIELD = P(tailBase + 2); // "060.010.010.050"
  const POS_NUMTOTAL_FIELD = P(tailBase + 3); // "060.010.010.380"
  const POS_GRADO_VALUE = P(tailBase + 4); // "070" (Grado value)
  const POS_GRADO_FIELD = P(tailBase + 5); // "060.010.010.060"
  // Identifier positions — one CvnExternalPKIdBean per identifier
  // Each adds 3 st entries (type, tipoCodigo, valor); the field code is shared (1 entry)
  const K = normIds.length;
  const idPositions = normIds.map((_, i) => ({
    type: P(tailBase + 6 + i * 3), // CvnExternalPKIdBean
    tipoCodigo: P(tailBase + 6 + i * 3 + 1), // e.g. "040" (DOI)
    valor: P(tailBase + 6 + i * 3 + 2), // the DOI/ISBN/etc value
  }));
  // The identifier field code "060.010.010.400" appears once after all identifiers
  const POS_ID_FIELD = K ? P(tailBase + 6 + K * 3) : -1;
  const issnBase = tailBase + 6 + K * 3 + (K ? 1 : 0);
  const L = normIssns.length;
  const issnPositions = normIssns.map((_, i) => ({
    type: P(issnBase + i * 3),
    tipoCodigo: P(issnBase + i * 3 + 1),
    valor: P(issnBase + i * 3 + 2),
  }));
  const POS_ISSN_FIELD = L ? P(issnBase + L * 3) : -1;
  // Section code is last
  const POS_SECTION = P(issnBase + L * 3 + (L ? 1 : 0)); // "060.010.010.000"

  // Per-author string table positions
  const authPos = []; // [{firstFamilyName, givenName, signature}, ...] in FULL positions
  let apIdx = 27; // st index of A1's firstFamilyName
  authPos.push({
    firstFamilyName: P(apIdx), // [27] → pos 31
    givenName: P(apIdx + 2), // [29] → pos 33
    signature: authorFields[0].signature ? P(apIdx + 3) : POS_EMPTY, // [30] or reuse empty
  });
  apIdx = authorFields[0].signature ? 31 : 30; // next st index after A1
  for (let i = 1; i < N; i++) {
    authPos.push({
      firstFamilyName: P(apIdx),
      givenName: P(apIdx + 1),
      signature: authorFields[i].signature ? P(apIdx + 2) : POS_EMPTY,
    });
    apIdx += 2 + (authorFields[i].signature ? 1 : 0);
  }

  // Build data stream
  const ds = [];

  // The publication's cvnIdBeans AutoPersistantHashSet always contains:
  //   8 fixed metadata beans (tipo, date, título, soporte, nombre, editorial, volumen, pages)
  //   + N author beans (CvnAuthorIdBean)
  //   + 3 extra beans (Posición de firma, Nº total de autores, Grado de contribución)
  //   + K digital identifier beans (CvnExternalPKIdBean — e.g. DOI)
  //   + L ISBN/ISSN beans (CvnExternalPKIdBean subtype 010, field 160)
  // = N + 11 + K + L total. The GWT-RPC collection serializer emits <type> <size> <element>…,
  // and the server reads exactly <size> elements. A wrong size causes stream desync → HTTP 500.
  const FIXED_METADATA_BEANS = 8;
  const EXTRA_BEANS = 3;
  const collectionSize = FIXED_METADATA_BEANS + N + EXTRA_BEANS + K + L;

  // Preamble: AutoPersistantHashSet | -1 | collectionSize | CvnStringId | 0 | tipoCodigo | 0
  ds.push(P(2), -1, collectionSize, P(3), 0, P(4), 0);

  // Field 1: Date wrapper (9|-1|0|10|0|11|0)
  ds.push(P(5), -1, 0, POS_BOOLEAN, 0, P(7), 0);
  // Field 2: Date value + tipo header (12|6|0|12|2026|0|13)
  ds.push(POS_INTEGER, month, 0, POS_INTEGER, year, 0, P(9));
  // Field 3: Titulo header (-1|0|10|0|7|0)
  ds.push(-1, 0, POS_BOOLEAN, 0, P(3), 0);
  // Field 4: Titulo value (14|0|15|-1|0|10|0)
  ds.push(P(10), 0, P(11), -1, 0, POS_BOOLEAN, 0);
  // Field 5: Soporte (7|0|16|0|17|-1|0|10|0)
  ds.push(P(3), 0, P(12), 0, P(13), -1, 0, POS_BOOLEAN, 0);
  // Field 6: Nombre (7|0|18|0|19|-1|0|10|0)
  ds.push(P(3), 0, P(14), 0, P(15), -1, 0, POS_BOOLEAN, 0);
  // Field 7: Editorial (7|0|20|0|21|-1|0|10|0)
  ds.push(P(3), 0, P(16), 0, P(17), -1, 0, POS_BOOLEAN, 0);
  // Field 8: Volumen (22|0|23|24|0|25|-1|0|10|0)
  ds.push(P(18), 0, P(19), P(20), 0, P(21), -1, 0, POS_BOOLEAN, 0);
  // Field 10: Pages (26|0|23|27|0|28|-1|0|10|0)
  // Note: in captured, pages uses [23]="" (the shared empty string), not a separate empty entry
  ds.push(P(22), 0, P(19), P(23), 0, P(24), -1, 0, POS_BOOLEAN, 0);

  // Each author (starts immediately after pages, no separate header)
  for (let i = 0; i < N; i++) {
    const ap = authPos[i];
    const pos = sorted[i].posicion || i + 1;
    // CvnAuthorIdBean header + CvnFamilyNameIdBean
    ds.push(POS_AUTHOR_TYPE, 0);
    ds.push(POS_FAMILY_TYPE, 0);
    // FamilyName: firstFamilyName, secondFamilyName (=empty), field code, parent
    ds.push(
      ap.firstFamilyName,
      POS_EMPTY,
      0,
      POS_FIELD_CODE,
      0,
      0,
      POS_BOOLEAN,
      0,
    );
    // givenName
    ds.push(ap.givenName);
    // signature
    ds.push(ap.signature);
    // signatureOrder (Integer)
    ds.push(POS_INTEGER, pos, 0);
    // field code + parent fields
    ds.push(POS_FIELD_CODE, -1, 0, POS_BOOLEAN, 0);
  }

  // Posición de firma (CvnDoubleId) — user's signing position
  ds.push(
    POS_DOUBLE_TYPE,
    0,
    POS_DOUBLE_CLASS,
    posicionFirma,
    0,
    POS_POSICION_FIELD,
    -1,
    0,
    POS_BOOLEAN,
    0,
  );

  // Nº total de autores (CvnDoubleId) — total author count
  ds.push(
    POS_DOUBLE_TYPE,
    0,
    POS_DOUBLE_CLASS,
    N,
    0,
    POS_NUMTOTAL_FIELD,
    -1,
    0,
    POS_BOOLEAN,
    0,
  );

  // Grado de contribución (CvnStringId) — value code e.g. "070"
  ds.push(
    P(3), // CvnStringId type
    0,
    POS_GRADO_VALUE,
    0,
    POS_GRADO_FIELD,
    -1,
    0,
    POS_BOOLEAN,
    0,
  );

  // Identifier beans (CvnExternalPKIdBean) — one per identifier (e.g. DOI).
  // Structure (from captured payload):
  //   TYPE | 0 | EMPTY_STRING | tipoCodigo | valor | 0 | ID_FIELD | -1 | 0 | BOOLEAN | 0
  // where tipoCodigo = "040" (DOI), valor = the DOI string,
  // and ID_FIELD = "060.010.010.400" (shared field code for the identifier section).
  for (let i = 0; i < K; i++) {
    const ip = idPositions[i];
    ds.push(
      ip.type, // CvnExternalPKIdBean
      0,
      POS_EMPTY, // empty string (null parent field)
      ip.tipoCodigo, // "040" (DOI)
      ip.valor, // the DOI value
      0,
      POS_ID_FIELD, // "060.010.010.400"
      -1,
      0,
      POS_BOOLEAN,
      0,
    );
  }

  // ISBN/ISSN beans are deliberately separate from digital identifiers:
  // subtype 010 + field 160 (DOI is subtype 040 + field 400).
  for (let i = 0; i < L; i++) {
    const ip = issnPositions[i];
    ds.push(
      ip.type,
      0,
      POS_EMPTY,
      ip.tipoCodigo,
      ip.valor,
      0,
      POS_ISSN_FIELD,
      -1,
      0,
      POS_BOOLEAN,
      0,
    );
  }

  // Section trailer
  ds.push(0, 0, POS_SECTION, 0, 0, POS_BOOLEAN, 0);

  // Build full payload
  const parts = [
    "7",
    "0",
    String(strCount),
    GWT.MODULE_BASE,
    GWT.STRONG_NAMES.DataGridControlService,
    "es.fecyt.cvn.editor.presentacion.DataGridControl.client.DataGridControlService",
    "persistirBeans",
    ...st.slice(1),
    "1",
    "2",
    "3",
    "4",
    "1",
    "5",
    "5",
    "0",
    ...ds.map(String),
  ];

  return parts.join("|") + "|";
}

/**
 * Add a new publication via direct GWT-RPC call (no browser needed).
 * @param {object} cookies - { cvnNode, jsessionid }
 * @param {object} meta - Publication metadata from DOI lookup
 * @returns {Promise<boolean>} true if successful
 */
export async function addPublicacionDirect({ cvnNode, jsessionid }, meta) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) {
    console.error("Not logged in. Session may have expired.");
    return false;
  }

  const hasAuthors = Array.isArray(meta.autores) && meta.autores.length > 0;

  // Find user's position in author list (from .env APELLIDO)
  const userApellido = process.env.APELLIDO || "";
  let userPosition = 0;
  if (hasAuthors && userApellido) {
    // Find which author matches the user's apellido
    const normalizedUserApellido = userApellido.toLowerCase();
    userPosition = meta.autores.findIndex(
      (a) => (a.apellido1 || "").toLowerCase() === normalizedUserApellido,
    );
    if (userPosition === -1) {
      console.warn(`  ⚠️ APELLIDO="${userApellido}" not found in author list`);
    } else {
      userPosition += 1; // 1-based position
      console.log(
        `  👤 User position: ${userPosition} (APELLIDO=${userApellido})`,
      );
    }
  }

  // Normalize authors: generate firma and set posicion
  if (hasAuthors) {
    meta.autores = meta.autores.map((a, i) => ({
      nombre: a.nombre || "",
      apellido1: a.apellido1 || "",
      apellido2: a.apellido2 || "",
      firma: a.firma || `${a.apellido1 || ""}, ${(a.nombre || "").charAt(0)}.`,
      // Use explicit posicion if provided, otherwise use 1-based index
      posicion: a.posicion || i + 1,
    }));

    // Posición de firma: the user's signing position in the author list.
    // Derived from the APELLIDO env var matched against author apellido1.
    // Falls back to 1 if APELLIDO is unset or not found.
    meta.posicionFirma =
      userPosition > 0 ? userPosition : meta.posicionFirma || 1;
    console.log(
      `  ✍️  Posición de firma: ${meta.posicionFirma}, Nº total de autores: ${meta.autores.length}`,
    );

    // Grado de contribución: default to first option "070"
    // (Autor/a o coautor/a de artículo en revista con comité evaluador de admisión externo)
    meta.gradoCodigo = meta.gradoCodigo || "070";
  }

  // Build identifiers list: if a DOI is present, add it as a DOI identifier
  // (tipo code "040", field 060.010.010.400). Caller can also pass explicit identifiers.
  const identificadores = Array.isArray(meta.identificadores)
    ? meta.identificadores
    : [];
  if (meta.doi && !identificadores.some((id) => id.valor === meta.doi)) {
    identificadores.push({ tipoCodigo: "040", valor: meta.doi });
  }

  const payload = hasAuthors
    ? buildPersistirBeansPayloadWithAuthors(meta, meta.autores, identificadores)
    : buildPersistirBeansPayload(meta);
  console.log(
    `  Payload: ${payload.length} chars, ${payload.split("|").length} tokens` +
      (hasAuthors ? ` (${meta.autores.length} authors)` : " (no authors)") +
      (identificadores.length
        ? ` (${identificadores.length} identifier(s))`
        : ""),
  );

  const { ok, status, body } = await gwtFetch(
    "DataGridControlService.rpc",
    cookie,
    payload,
  );

  if (!ok) {
    if (status === 403) {
      console.error("Session expired.");
    } else {
      console.error(`RPC failed: HTTP ${status}: ${body?.slice(0, 200)}`);
    }
    return false;
  }

  // Check response
  if (body.startsWith("//OK")) {
    console.log("  ✅ persistirBeans response: OK");
    return true;
  } else if (body.startsWith("//EX")) {
    console.error(`  ❌ Server error: ${body.slice(0, 200)}`);
    return false;
  }

  console.error(`  ❌ Unexpected response: ${body.slice(0, 200)}`);
  return false;
}
