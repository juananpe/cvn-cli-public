import {
  getIndicadoresGenerales as getIndicadoresGeneralesDirect,
  setIndicadoresGenerales as setIndicadoresGeneralesDirect,
} from "./rpc-client.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { readFileSync } from "fs";
import { resolve } from "path";
import { htmlToText, textToHtml } from "./gwt-rpc.js";

export { textToHtml };

export function loadIndicadoresGeneralesFile(path) {
  if (!path) throw new Error("--indicadores-file is required with --add.");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    throw new Error(`Could not read indicadores file: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Indicadores file must contain a JSON object.");
  }
  const hasHtml = Object.hasOwn(parsed, "html");
  const hasTexto = Object.hasOwn(parsed, "texto");
  if (!hasHtml && !hasTexto) {
    throw new Error('Indicadores file must contain an "html" or "texto" field.');
  }
  if (hasHtml && typeof parsed.html !== "string") {
    throw new Error('Indicadores "html" must be a string.');
  }
  if (hasTexto && typeof parsed.texto !== "string") {
    throw new Error('Indicadores "texto" must be a string.');
  }
  const html = hasHtml ? parsed.html : textToHtml(parsed.texto);
  return { html, texto: hasTexto ? parsed.texto : htmlToText(html) };
}

function resolveCookies({ json = false } = {}) {
  const log = json ? console.error : console.log;
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    log("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }
  const envCvnNode = process.env.CVN_NODE;
  if (envCvnNode) {
    log(" Using cookies from environment variables");
    return {
      cvnNode: envCvnNode,
      jsessionid: process.env.CVN_JSESSIONID || null,
    };
  }
  log("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const e = requireExtensionAuth({ quiet: true });
    return { cvnNode: e.cvnNode, jsessionid: e.jsessionid };
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(1);
  }
}

export async function runIndicadoresGenerales(opts = {}) {
  const { cvnNode, jsessionid } = resolveCookies({ json: opts.json });
  if (opts.add) {
    if (!opts.direct) {
      throw new Error("Writing indicadores generales requires --direct.");
    }
    const value = loadIndicadoresGeneralesFile(opts.indicadoresFile);
    const result = await setIndicadoresGeneralesDirect(
      { cvnNode, jsessionid },
      value,
    );
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log("✅ Indicadores generales guardados correctamente.");
    return result;
  }
  const log = opts.json ? console.error : console.log;
  log("Fetching indicadores generales via direct RPC...");
  const data = await getIndicadoresGeneralesDirect({ cvnNode, jsessionid });
  if (!data) {
    console.error("Direct RPC failed.");
    process.exit(1);
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
  } else if (opts.raw) {
    console.log(`\n╔══════════════════════════════════════════════════════╗`);
    console.log(`║  CVN - Indicadores generales de calidad de la        ║`);
    console.log(`║  producción científica (raw HTML)                     ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n${data.html || "(empty — textarea has no content)"}\n`);
  } else {
    const body =
      data.texto && data.texto.length
        ? data.texto
        : "(empty — textarea has no content)";
    console.log(`\n╔══════════════════════════════════════════════════════╗`);
    console.log(`║  CVN - Indicadores generales de calidad de la        ║`);
    console.log(`║  producción científica                                 ║`);
    console.log(`╚══════════════════════════════════════════════════════╝`);
    console.log(`\n${body}\n`);
  }
  return data;
}
