#!/usr/bin/env node

/**
 * cvn-cli — CLI to automate FECYT CVN editor
 *
 * Usage:
 *   cvn-cli --auth             Wait for the Chrome extension to refresh the cache
 *   cvn-cli --profile          Show personal identification data from CVN
 *   cvn-cli --profile --json   Output as JSON
 *   cvn-cli --help             Show help
 *   cvn-cli --version          Show version
 *
 * Environment variables (set in .env file or shell):
 *   CVN_NODE         CVN_NODE session cookie value
 *   CVN_JSESSIONID   JSESSIONID cookie value (HttpOnly, must copy manually)
 *   CVN_HEADLESS     Set to "false" to run browser in visible mode
 *   CVN_SLOW_MO      Slow down browser actions (ms, for debugging)
 */

import { config } from "dotenv";
config({ quiet: true }); // Load .env file if present

import { Command } from "commander";
import { runProfile } from "./profile.js";
import { runPublicaciones } from "./publicaciones-cmd.js";
import { runCongresos } from "./congresos-cmd.js";
import { runDivulgacion } from "./divulgacion-cmd.js";
import { runComites } from "./comites-cmd.js";
import { runEstancias } from "./estancias-cmd.js";
import { runPeriodos } from "./periodos-cmd.js";
import { runOtrosMeritos } from "./otrosmeritos-cmd.js";
import { runIndicadoresGenerales } from "./indicadores-generales-cmd.js";
import { runTextoLibre } from "./texto-libre-cmd.js";
import { runIndiceH } from "./indice-h-cmd.js";
import { runAddImpacto } from "./impacto-cmd.js";
import { runAddCitas } from "./citas-cmd.js";
import { runActividadCientifica } from "./actividad-cientifica-cmd.js";
import { runSituacion } from "./situacion-cmd.js";
import { runFormacion } from "./formacion-cmd.js";
import { runDocente } from "./docente-cmd.js";
import { runExperienciaCientifica } from "./experiencia-cientifica-cmd.js";
import { deleteItemDirect } from "./rpc-client.js";
import { loadCookieCache, waitForExtensionAuth } from "./auth.js";

const pkg = { version: "0.1.0" };

const program = new Command();

program
  .name("cvn-cli")
  .description("CLI to automate FECYT CVN editor (https://editor.cvn.fecyt.es)")
  .version(pkg.version)
  .option(
    "--auth",
    "Wait for the Chrome extension to refresh the session cache",
  )
  .option("--profile", "Show personal identification data from CVN")
  .option(
    "--situacion",
    "Show professional summary, current position, and previous positions from CVN",
  )
  .option(
    "--formacion",
    "Show selected academic education, languages, and teacher-training courses",
  )
  .option(
    "--docente",
    "Show selected teaching activity, publications, projects, and merits",
  )
  .option(
    "--experiencia-cientifica",
    "Show populated scientific and technological experience sections",
  )
  .option("--publicaciones", "Show scientific publications from CVN")
  .option(
    "--detail",
    "Show full publication details (authors, DOI, volumen, etc.). " +
      "Direct mode only: issues one extra RPC per publication.",
  )
  .option(
    "--add",
    "Add or update data in CVN (publication, congreso, H-Index, periodos, or indicadores generales)",
  )
  .option(
    "--add-impacto",
    "Add the JCR Índice de impacto to an existing publication (requires --doi)",
  )
  .option(
    "--add-citas",
    "Add the Google Scholar citation count (Citas) to an existing publication (requires --doi)",
  )
  .option("--citation-count <number>", "Verified Google Scholar count for --add-citas (skip scraping)")
  .option("--doi <doi>", "DOI of the publication to add (used with --add / --add-impacto)")
  .option(
    "--publication-file <path>",
    "JSON metadata for a DOI-less publication (use with --publicaciones --add --direct)",
  )
  .option(
    "--congreso-file <path>",
    "JSON metadata for a congreso (use with --congresos --add)",
  )
  .option(
    "--capture",
    "Log the persistirBeans RPC payload/response (verify --add)",
  )
  .option("--congresos", "Show works presented at conferences from CVN")
  .option("--divulgacion", "Show divulgacion activities from CVN")
  .option("--comites", "Show scientific committees from CVN")
  .option("--estancias", "Show research stays from CVN")
  .option(
    "--periodos",
    "Show / add research, teaching, and knowledge transfer activity periods from CVN",
  )
  .option(
    "--periodos-file <path>",
    "JSON file with periodos to add (used with --periodos --add)",
  )
  .option(
    "--otrosmeritosinv",
    "Show other research merits (free text) from CVN",
  )
  .option(
    "--indicadores-generales",
    "Show / update quality indicators of scientific production (rich text) from CVN",
  )
  .option(
    "--indicadores-file <path>",
    "JSON with html or texto (use with --indicadores-generales --add --direct)",
  )
  .option(
    "--texto-libre",
    "Show / update the free CV summary and leadership merits (rich text) from CVN",
  )
  .option(
    "--texto-file <path>",
    "JSON with the rich-text fields to write (use with --texto-libre --add --direct)",
  )
  .option(
    "--indice-h",
    "List / add the H-Index (Producción científica). Use with --add to scrape Google Scholar and persist it",
  )
  .option(
    "--source <source>",
    "H-Index source for --indice-h --add: google|scopus|wos|otros (default: google)",
  )
  .option(
    "--h-index <number>",
    "Override the scraped H-Index value (for --indice-h --add testing)",
  )
  .option(
    "--actividad-cientifica",
    "Show all Actividad Científica sections at once",
  )
  .option("--json", "Output profile data as JSON (for programmatic use)")
  .option(
    "--raw",
    "Output raw rich-text HTML (for --situacion / --docente / --experiencia-cientifica / --actividad-cientifica / --indicadores-generales / --texto-libre) instead of plain text",
  )
  .option("--delete <itemId>", "Delete one publication or congreso by itemId (requires --direct)")
  .option("--direct", "Use direct GWT-RPC calls (fast, no browser)")
  .option("--headless", "Run browser in headless mode (default: true)")
  .option("--no-headless", "Run browser in visible mode for debugging")
  .action(async (options) => {
    if (options.citationCount !== undefined &&
        (!options.publicaciones || !options.addCitas || options.addImpacto || options.add ||
         !/^[1-9]\d*$/.test(options.citationCount) || !Number.isSafeInteger(Number(options.citationCount)))) {
      program.error("Use --citation-count with --publicaciones --add-citas and a positive integer.");
    }
    if (options.delete !== undefined) {
      const allowed = ["publicaciones", "congresos", "direct", "delete", "json", "headless"];
      if (!options.direct || !!options.publicaciones === !!options.congresos ||
          Object.keys(options).some((key) => !allowed.includes(key)) ||
          !/^[1-9]\d*$/.test(options.delete)) {
        program.error("Use --publicaciones or --congresos with --direct --delete <itemId> [--json].");
      }
      const collection = options.publicaciones ? "publicaciones" : "congresos";
      try {
        const session = loadCookieCache() || {
          cvnNode: process.env.CVN_NODE,
          jsessionid: process.env.CVN_JSESSIONID,
        };
        if (!session.cvnNode) throw new Error("Run cvn-cli --auth first.");
        const deleted = await deleteItemDirect(session, collection, Number(options.delete));
        console.log(options.json
          ? JSON.stringify({ success: true, deleted })
          : `Deleted ${deleted.itemId} — ${deleted.titulo}`);
      } catch (error) {
        program.error(error.message);
      }
    } else if (options.auth) {
      try {
        await waitForExtensionAuth();
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.profile) {
      await runProfile({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
      });
    } else if (options.situacion) {
      try {
        await runSituacion({
          json: options.json,
          raw: options.raw,
          direct: options.direct,
        });
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.formacion) {
      try {
        await runFormacion({
          json: options.json,
          direct: options.direct,
        });
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.docente) {
      try {
        await runDocente({
          json: options.json,
          raw: options.raw,
          direct: options.direct,
        });
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.experienciaCientifica) {
      try {
        await runExperienciaCientifica({
          json: options.json,
          raw: options.raw,
          direct: options.direct,
        });
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.publicaciones && options.addImpacto) {
      await runAddImpacto({
        doi: options.doi,
        direct: options.direct,
        headless: options.headless,
        json: options.json,
        capture: options.capture,
      });
    } else if (options.publicaciones && options.addCitas) {
      await runAddCitas({
        citationCount: options.citationCount,
        doi: options.doi,
        direct: options.direct,
        headless: options.headless,
        json: options.json,
      });
    } else if (options.publicaciones) {
      await runPublicaciones({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        detail: options.detail,
        add: options.add,
        doi: options.doi,
        publicationFile: options.publicationFile,
        capture: options.capture,
      });
    } else if (options.congresos) {
      await runCongresos({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        add: options.add,
        congresoFile: options.congresoFile,
        capture: options.capture,
      });
    } else if (options.divulgacion) {
      await runDivulgacion({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
      });
    } else if (options.comites) {
      await runComites({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
      });
    } else if (options.estancias) {
      await runEstancias({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
      });
    } else if (options.periodos) {
      await runPeriodos({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        add: options.add,
        periodosFile: options.periodosFile,
        capture: options.capture,
      });
    } else if (options.otrosmeritosinv) {
      await runOtrosMeritos({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
      });
    } else if (options.indicadoresGenerales) {
      await runIndicadoresGenerales({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        raw: options.raw,
        add: options.add,
        indicadoresFile: options.indicadoresFile,
      });
    } else if (options.textoLibre) {
      try {
        await runTextoLibre({
          headless: options.headless,
          json: options.json,
          direct: options.direct,
          raw: options.raw,
          add: options.add,
          textoFile: options.textoFile,
        });
      } catch (err) {
        console.error(`\n❌ ${err.message}`);
        process.exit(1);
      }
    } else if (options.indiceH) {
      await runIndiceH({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        add: options.add,
        source: options.source,
        hIndex: options.hIndex ? parseInt(options.hIndex, 10) : null,
      });
    } else if (options.actividadCientifica) {
      await runActividadCientifica({
        headless: options.headless,
        json: options.json,
        direct: options.direct,
        raw: options.raw,
      });
    } else {
      program.help();
    }
  });

program.parse(process.argv);

// If no args provided, show help
if (process.argv.length <= 2) {
  program.help();
}
