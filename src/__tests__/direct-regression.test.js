import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseCongresosResponse,
  parseDivulgacionResponse,
  parsePeriodosResponse,
} from "../gwt-rpc.js";
import { buildPersistirCitasPayload, deleteItemDirect } from "../rpc-client.js";

function grid(fields, tail = []) {
  const strings = ["java.util.HashMap/1", "java.lang.String/2"];
  const tokens = [10001, 1, fields.length];
  for (const [code, value] of fields) {
    tokens.push(2, strings.push(code), 2, strings.push(value));
  }
  return "//OK" + JSON.stringify([...tokens, ...tail].reverse().concat([strings, 0, 7]));
}

const congress = grid([
  ["060.010.020.030", "Trabajo"],
  ["060.010.020.100", "Evento"],
  ["060.010.020.110", "Entidad"],
  ["060.010.020.190", "01/01/2025"],
]);

test("congress and outreach grids use field codes, including date-first order", () => {
  assert.deepEqual(parseCongresosResponse(congress), [{
    titulo: "Trabajo", nombreCongreso: "Evento", entidadOrganizadora: "Entidad",
    fecha: "01/01/2025", itemId: 10001,
  }]);
  assert.deepEqual(parseDivulgacionResponse(grid([
    ["060.010.040.170", "2024"],
    ["060.010.040.080", "Evento"],
    ["060.010.040.090", "Entidad"],
    ["060.010.040.010", "Trabajo"],
  ])), [{
    titulo: "Trabajo", nombreEvento: "Evento", entidadOrganizadora: "Entidad",
    fecha: "2024", itemId: 10001,
  }]);
});

test("periods resolve a reference across an intervening different row", () => {
  const body = grid([
    ["060.030.070.160", "Quinquenio"],
    ["060.030.070.050", "Universidad"],
    ["060.030.070.110", "2025"],
  ], [
    10002, 1, 3, -17, 2, 6, -19, 0, -21, 0,
    10003, 1, 3, -17, -18, -19, -20, -21, 0,
  ]);
  const rows = parsePeriodosResponse(body);
  assert.equal(rows[2].titulo, "Quinquenio");
  assert.equal(rows[2].entidad, "Universidad");
});

test("citation insertion keeps the publication graph and refuses a mismatched id", () => {
  const raw = readFileSync(new URL("./fixtures/publicacion-detail-raw.txt", import.meta.url), "utf8");
  const parts = buildPersistirCitasPayload(raw, 42, 100038).split("|");
  const data = parts.slice(3 + Number(parts[2]) + 6, -1).map(Number);
  assert.ok(parts.includes("Google Scholar"));
  assert.equal(data[4], 18);
  assert.equal(data.at(-2), 100038);
  assert.equal(data.at(-1), -15);
  assert.throws(() => buildPersistirCitasPayload(raw, 42, 100039), /itemId/);
  assert.throws(() => buildPersistirCitasPayload(raw, 0, 100038), /Invalid/);
});

test("deletion checks section membership and verifies the last row disappeared", async (t) => {
  const deleted = [];
  t.mock.method(globalThis, "fetch", async (_, { body }) => {
    if (body.includes("|borrarBean|")) {
      deleted.push(body);
      return new Response("//OK[0,[],0,7]");
    }
    if (body.includes("|beansPorPagina|")) {
      return new Response(deleted.length
        ? '//OK[0,1,["[Les.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNRegistroGrid;/3878661611"],0,7]'
        : congress);
    }
    return new Response('//OK[1,["MessagesAuthenticationType"],0,7]');
  });
  const session = { cookieHeader: "test", cvnNode: "test" };
  await assert.rejects(deleteItemDirect(session, "congresos", 10002), /verify/);
  await assert.rejects(deleteItemDirect(session, "periodos", 10001), /Unsupported/);
  assert.equal(deleted.length, 0);
  const row = await deleteItemDirect(session, "congresos", 10001);
  assert.equal(row.titulo, "Trabajo");
  assert.equal(deleted.length, 1);
  assert.ok(deleted[0].endsWith("|060.010.020.000|1|2|3|4|2|5|6|7|6|10001|"));
});

test("updating a Scholar count changes only its value and rejects another source", () => {
  const strings = [
    "EditControlResult", "beans.CvnItemIdBean/1", "rO0ABXcEAAAAAA==",
    "beans.AutoPersistantHashSet/1", "java.lang.Integer/3438268394",
    "es.fecyt.cvn.codes.idBeans.beans.CvnDoubleId/1593671761",
    "java.lang.Double/858496421", "060.010.010.310", "OTHERS",
    "060.010.010.320", "Google Scholar", "060.010.010.370",
    "060.010.010.000",
  ];
  const tokens = [
    1, 2, 3, 4, -2, 1, 6, 3, 7, 45, 3, 8, -4,
    3, 9, 3, 10, -4, 3, 11, 3, 12, -4, 13, 0, 5, 12345, -6,
  ];
  const raw = "//OK" + JSON.stringify(tokens.reverse().concat([strings, 0, 7]));
  const payload = buildPersistirCitasPayload(raw, 50, 12345);
  assert.equal(payload, buildPersistirCitasPayload(raw, 45, 12345).replace("|45|", "|50|"));
  assert.throws(() => buildPersistirCitasPayload(raw.replace("Google Scholar", "Other"), 50, 12345));
});
