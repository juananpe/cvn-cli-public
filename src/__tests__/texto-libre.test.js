import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { formatTextoLibre, normalizeTextoLibreData } from "../texto-libre.js";
import { loadTextoLibreFile } from "../texto-libre-file.js";

test("normalizeTextoLibreData keeps html and derives plain text", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo:
      "<b>Liderazgo</b><br>Coordinación universidad-empresa",
  });

  assert.equal(data.resumenLibreCurriculum.html, "<b>Resumen</b><br>Software &amp; IA");
  assert.equal(data.resumenLibreCurriculum.texto, "Resumen\nSoftware & IA");
  assert.equal(
    data.otrosMeritosLiderazgo.texto,
    "Liderazgo\nCoordinación universidad-empresa",
  );
});

test("formatTextoLibre default output strips tags", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo: "",
  });

  const output = formatTextoLibre(data);
  assert.match(output, /Resumen libre del currículum/);
  assert.match(output, /Resumen\nSoftware & IA/);
  assert.doesNotMatch(output, /<b>Resumen<\/b>/);
  assert.match(output, /\(empty — textarea has no content\)/);
});

test("formatTextoLibre raw output preserves rich-text HTML", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo: "<i>Liderazgo</i>",
  });

  const output = formatTextoLibre(data, { raw: true });
  assert.match(output, /<b>Resumen<\/b><br>Software &amp; IA/);
  assert.match(output, /<i>Liderazgo<\/i>/);
});

// --- --add --texto-file loader ---

function writeTextoFile(contents) {
  const dir = mkdtempSync(join(tmpdir(), "cvn-texto-"));
  const file = join(dir, "texto.json");
  writeFileSync(
    file,
    typeof contents === "string" ? contents : JSON.stringify(contents),
  );
  return file;
}

test("loadTextoLibreFile keeps html and derives plain text", () => {
  const values = loadTextoLibreFile(
    writeTextoFile({
      resumenLibreCurriculum: { html: "<b>Resumen</b><br>Software &amp; IA" },
    }),
  );
  assert.deepEqual(values, {
    resumenLibreCurriculum: {
      html: "<b>Resumen</b><br>Software &amp; IA",
      texto: "Resumen\nSoftware & IA",
    },
  });
});

test("loadTextoLibreFile escapes plain text into html", () => {
  const values = loadTextoLibreFile(
    writeTextoFile({
      otrosMeritosLiderazgo: { texto: 'A < B & "C"\nsegunda línea' },
    }),
  );
  assert.equal(
    values.otrosMeritosLiderazgo.html,
    "A &lt; B &amp; &quot;C&quot;<br/>segunda línea",
  );
  assert.equal(values.otrosMeritosLiderazgo.texto, 'A < B & "C"\nsegunda línea');
});

test("loadTextoLibreFile rejects unknown, empty, and malformed files", () => {
  assert.throws(
    () => loadTextoLibreFile(writeTextoFile({ resumen: { texto: "x" } })),
    /Unknown field\(s\): resumen/,
  );
  assert.throws(
    () => loadTextoLibreFile(writeTextoFile({})),
    /Provide at least one of/,
  );
  assert.throws(
    () => loadTextoLibreFile(writeTextoFile({ otrosMeritosLiderazgo: {} })),
    /must contain an "html" or "texto" field/,
  );
  assert.throws(
    () => loadTextoLibreFile(writeTextoFile({ resumenLibreCurriculum: "x" })),
    /must be an object/,
  );
  assert.throws(
    () => loadTextoLibreFile(writeTextoFile("{not json")),
    /Could not read texto libre file/,
  );
});
