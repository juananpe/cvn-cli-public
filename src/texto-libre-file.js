/**
 * Loader for the JSON file consumed by
 * `cvn-cli --texto-libre --add --direct --texto-file <path>`.
 *
 * The file mirrors the keys returned by `--texto-libre --json`:
 *
 *   {
 *     "resumenLibreCurriculum": { "html": "..." },   // or { "texto": "..." }
 *     "otrosMeritosLiderazgo": { "texto": "..." }
 *   }
 *
 * Each field is optional; omitted fields are left untouched in the CVN.
 */
import { readFileSync } from "fs";
import { resolve } from "path";

import { htmlToText, textToHtml } from "./gwt-rpc.js";
import { TEXTO_LIBRE_FIELDS } from "./texto-libre.js";

const FIELD_KEYS = TEXTO_LIBRE_FIELDS.map(({ key }) => key);

function normalizeField(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`"${key}" must be an object with an "html" or "texto" field.`);
  }
  const hasHtml = Object.hasOwn(value, "html");
  const hasTexto = Object.hasOwn(value, "texto");
  if (!hasHtml && !hasTexto) {
    throw new Error(`"${key}" must contain an "html" or "texto" field.`);
  }
  if (hasHtml && typeof value.html !== "string") {
    throw new Error(`"${key}.html" must be a string.`);
  }
  if (hasTexto && typeof value.texto !== "string") {
    throw new Error(`"${key}.texto" must be a string.`);
  }
  const html = hasHtml ? value.html : textToHtml(value.texto);
  return { html, texto: hasTexto ? value.texto : htmlToText(html) };
}

export function loadTextoLibreFile(path) {
  if (!path) throw new Error("--texto-file is required with --add.");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    throw new Error(`Could not read texto libre file: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Texto libre file must contain a JSON object.");
  }

  const unknown = Object.keys(parsed).filter((key) => !FIELD_KEYS.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown field(s): ${unknown.join(", ")}. Use: ${FIELD_KEYS.join(", ")}.`,
    );
  }

  const values = {};
  for (const key of FIELD_KEYS) {
    if (Object.hasOwn(parsed, key)) {
      values[key] = normalizeField(parsed[key], key);
    }
  }
  if (Object.keys(values).length === 0) {
    throw new Error(`Provide at least one of: ${FIELD_KEYS.join(", ")}.`);
  }
  return values;
}
