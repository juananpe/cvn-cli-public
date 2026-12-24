# cvn-cli

CLI to automate the [FECYT CVN Editor](https://editor.cvn.fecyt.es).

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Install the native bridge and load the companion Chrome extension
npm run auth:install-host

# 3. Run (fast direct RPC mode — ~0.6s)
node src/cli.js --profile --direct
```

No `.env` files. No copying cookies from DevTools. 🎉

## Commands

All commands accept these global flags:

| Flag            | Description                                                                     |
| --------------- | ------------------------------------------------------------------------------- |
| `--direct`      | Fast GWT-RPC mode (~0.5s, no browser). Default mode uses Playwright (~5-10s).   |
| `--json`        | Machine-readable JSON output (for scripting and programmatic use).              |
| `--headless`    | Run the browser in headless mode (default: `true`).                             |
| `--no-headless` | Run the browser in visible mode (for debugging). Same as `CVN_HEADLESS=false`.  |

### Session

| Command          | Description                                                     |
| ---------------- | --------------------------------------------------------------- |
| `cvn-cli --auth` | Wait for the Chrome extension to refresh the session cache      |

### Profile and professional situation

| Command                                         | Description                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| `cvn-cli --profile`                             | Personal identification data from CVN                                |
| `cvn-cli --situacion --direct`                  | Professional summary, current position, and previous positions       |
| `cvn-cli --formacion --direct`                  | Selected degrees, doctorates, languages, and teacher-training courses |
| `cvn-cli --docente --direct`                    | Selected teaching activity, publications, innovation, and merits     |
| `cvn-cli --experiencia-cientifica --direct`     | Populated scientific and technological experience sections           |

### Publicaciones

| Command                                                       | Description                                                                                         |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `cvn-cli --publicaciones`                                     | List all scientific publications                                                                    |
| `cvn-cli --publicaciones --detail --direct`                   | Full details per publication (authors, DOI, volume, etc.); issues one extra RPC per publication     |
| `cvn-cli --publicaciones --add --doi <DOI>`                   | Add a publication by looking up its DOI via CrossRef (opens the CVN form and auto-fills it)         |
| `cvn-cli --publicaciones --add --publication-file <JSON> --direct` | Add a DOI-less publication from a JSON metadata file using direct RPC                         |
| `cvn-cli --publicaciones --add --doi <DOI> --capture`         | Log the `persistirBeans` RPC payload/response (to verify the `--add` save)                          |
| `cvn-cli --publicaciones --add-impacto --doi <DOI>`           | Add the JCR *Índice de impacto* to an existing publication                                          |
| `cvn-cli --publicaciones --add-citas --doi <DOI>`             | Add the Google Scholar citation count (*Citas*) to an existing publication                          |

#### Direct updates and deletion

With `--direct --json`, progress goes to stderr. Read `itemId` from the
appropriate list before deleting. Deletion is immediate and checks the
remaining IDs after the request.

```bash
node src/cli.js --publicaciones --direct --json
node src/cli.js --congresos --direct --json
# Replace ITEM_ID with the numeric ID of the copy to remove.
node src/cli.js --publicaciones --direct --delete ITEM_ID
node src/cli.js --congresos --direct --delete ITEM_ID
```

If Scholar blocks automated access, supply a positive count verified on the
profile with `--publicaciones --add-citas --doi DOI --citation-count N --direct`.
The direct update preserves the publication graph and checks the saved detail.
Ambiguous citation sources or multiple matching titles stop the update.
Automatic Scholar lookup requires Playwright. JCR updates may fall back to
the browser when optional fields such as citations are present.

#### Add a publication without a DOI

Copy and edit [`examples/paper.json`](examples/paper.json), then run:

```bash
node src/cli.js --publicaciones --add --direct \
  --publication-file examples/paper.json
```

The JSON file describes one publication. Required fields are `titulo`,
`tipoCodigo`, `soporteCodigo`, `nombrePublicacion`, `fecha`, and at least one
entry in `autores`. Dates use `MM/YYYY` or `DD/MM/YYYY`. Optional fields include
`editorial`, `volumen`, `paginas`, `issn`/`issns`, `posicionFirma`, and
`gradoCodigo`. An optional `doi` is stored as the publication's DOI. When a
validated `jcr` object is present, the CLI automatically adds its category,
impact factor, quartile, rank, and journal count after creating the paper.
The automatic JCR step works with or without a DOI. ISSNs use the `NNNN-NNNX`
format.

This workflow currently requires `--direct`. It does not check for duplicate
publications.

### Other Actividad Científica sections

| Command                                    | Description                                                       |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `cvn-cli --congresos`                      | Works presented at conferences                                    |
| `cvn-cli --congresos --add --congreso-file <json>` | Add a conference work from JSON (browser or `--direct`)       |
| `cvn-cli --divulgacion`                    | Divulgación activities                                            |
| `cvn-cli --comites`                        | Scientific committees                                             |
| `cvn-cli --estancias`                      | Research stays                                                    |
| `cvn-cli --otrosmeritosinv`                | Other research merits (free text)                                 |
| `cvn-cli --indicadores-generales`          | Quality indicators of scientific production (free text)           |
| `cvn-cli --indicadores-generales --raw`    | Output the raw rich-text HTML instead of plain text               |
| `cvn-cli --texto-libre`                    | Free CV summary and leadership merits (rich text)                 |
| `cvn-cli --texto-libre --raw`              | Output the raw rich-text HTML instead of plain text               |
| `cvn-cli --texto-libre --json --direct`    | Output both rich-text fields as `{ texto, html }` via direct RPC  |
| `cvn-cli --texto-libre --add --direct --texto-file <json>` | Write one or both rich-text fields                  |

#### Known Sections

| Section | Code | Read | Add |
| --- | --- | --- | --- |
| Congresos | `060.010.020.000` | ✅ browser / direct | ✅ `--congresos --add` browser / direct |
| Comités científicos | `060.020.010.000` | ✅ browser / direct | ❌ |
| Organización I+D+i | `060.020.030.000` | ❌ | ❌ |

Copy and edit [`examples/congreso.json`](examples/congreso.json) to add one
conference work. Browser mode supports all fields shown in the example. Direct
mode currently accepts the five fields established by the committed live RPC
capture: `titulo`, `fecha`, `nombreCongreso`, `tipoEventoCodigo`, and
`tipoParticipacionCodigo`; it rejects non-empty unmapped optional fields rather
than guessing their GWT bean codes.

### Períodos (Quinquenios / Sexenios)

| Command                                                      | Description                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `cvn-cli --periodos`                                         | List research, teaching, and knowledge-transfer activity periods |
| `cvn-cli --periodos --add --periodos-file <json>`            | Add Quinquenios / Sexenios from a JSON file (browser mode)       |
| `cvn-cli --periodos --add --direct --periodos-file <json>`   | Add periodos via direct GWT-RPC (fast, no browser). Tested live. |

See [Periodos JSON format](#periodos-json-format) below.

### Índice H

| Command                                        | Description                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| `cvn-cli --indice-h`                           | List the H-Index entries (Producción científica)                                     |
| `cvn-cli --indice-h --add`                     | Scrape Google Scholar and persist the H-Index                                        |
| `cvn-cli --indice-h --add --source <source>`   | H-Index source: `google` (default), `scopus`, `wos`, `otros`                         |
| `cvn-cli --indice-h --add --h-index <number>`  | Override the scraped value (handy for testing without re-scraping)                   |

### All sections at once

| Command                                           | Description                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------- |
| `cvn-cli --actividad-cientifica --direct`         | Show all supported Actividad Científica sections in one command             |
| `cvn-cli --actividad-cientifica --direct --json`  | Return the complete aggregate as valid JSON                                 |

The aggregate includes publicaciones, congresos, divulgación, comités,
estancias, períodos, otros méritos, indicadores generales, and Índice H.
The individual section flags remain available for focused queries.

### Misc

| Command             | Description  |
| ------------------- | ------------ |
| `cvn-cli --help`    | Show help    |
| `cvn-cli --version` | Show version |

## Two modes of operation

| Mode           | Flag        | Speed | How it works                                                                                                                                                                                                 |
| -------------- | ----------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Direct RPC** | `--direct`  | ~0.5s | Sends GWT-RPC requests directly via `fetch()`. Parses the serialized token stream to extract HashMap records and rich-text controls. Works for profile, publicaciones, congresos, divulgacion, comités, periodos, H-Index, indicadores generales, and texto libre. |
| **Browser**    | _(default)_ | ~5s   | Launches a headless Chromium via Playwright, navigates to the CVN editor, and scrapes form fields from the DOM.                                                                                              |

### When to use each

- **`--direct`** is ~9× faster and doesn't need a browser. Use it for quick lookups.
- **Browser mode** (default) is the fallback when a section cannot be decoded directly.

Profile dates stored as `CvnDateDayMonthYearId`, including `fechaNacimiento`,
are decoded by direct mode to `dd/mm/yyyy` format.

## Authentication

cvn-cli talks to **two** independent services, each with its own session:

| Service | What it is used for | Session |
| --- | --- | --- |
| CVN editor (`editor.cvn.fecyt.es`) | every section: publications, congresos, periodos, … | `CVN_NODE` + `JSESSIONID` |
| Clarivate JCR (`jcr.clarivate.com`) | `--add-impacto` (impact factor, category, quartile) | `PSSID` |

- **`CVN_NODE`**: Apache mod_jk load balancer sticky-session cookie.
- **`JSESSIONID`**: The actual Java session identifier.

### Chrome extension authentication

```bash
# Register the native messaging bridge for your user account:
npm run auth:install-host
```

Then open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**,
and select this repository's `chrome-extension` directory. Log in at
`https://editor.cvn.fecyt.es` (and, for JCR data, at `https://jcr.clarivate.com`)
and click **CVN CLI Authentication** in Chrome's extension menu.

One click captures both sessions and refreshes:

- `~/.cvn-cli/cookies.json` — the CVN cookies
- `~/.cvn-cli/clarivate.json` — the Clarivate `PSSID`

The extension sends them through Chrome Native Messaging. The two logins are
handled independently: if one of them is missing, the click still saves the other
half and the extension badge turns yellow (`!`) with a tooltip telling you exactly
which site still needs a login. A green `OK` badge means both caches were
refreshed. It works whether or not `cvn-cli --auth` is running.

> After updating an already-installed copy, reload the extension in
> `chrome://extensions` — version 1.1.0 adds the Clarivate host permission.

The optional `cvn-cli --auth` command waits for a fresh click and reports when
the cache has been updated. When cookies expire, log in again and click the
extension.

### Cookie resolution order

When you run `cvn-cli --profile`, cookies are resolved in this order:

1. **Cached file** — `~/.cvn-cli/cookies.json` (populated by the extension)
2. **Environment variables** — `CVN_NODE` / `CVN_JSESSIONID`

The Clarivate `PSSID` needed by `--add-impacto` is resolved in this order:

1. **Environment variable** — `JCR_PSSID`
2. **Cached file** — `~/.cvn-cli/clarivate.json` (populated by the extension)

Direct access to Chrome's cookie database is intentionally not used. Chrome
decrypts the cookies inside the extension and limits access to the CVN and
Clarivate hosts.

### Manual setup (CI/CD or headless servers)

If you're running in an environment without Chrome (CI/CD, Docker, remote server), set cookies via environment variables:

```bash
export CVN_NODE="YOUR_CVN_NODE"
export CVN_JSESSIONID="YOUR_CVN_JSESSIONID"
export JCR_PSSID='"YOUR_CLARIVATE_PSSID"'   # only needed for --add-impacto
```

> **How to get the values**: F12 → Application → Cookies → `https://editor.cvn.fecyt.es`
> (CVN) and → `https://jcr.clarivate.com` (`PSSID`) in Chrome. `PSSID` is a
> quoted-string cookie; keep the surrounding quotes.

## Architecture

```
cvn-cli
├── src/
│   ├── cli.js                  # CLI entry point (commander.js)
│   ├── auth.js                 # Extension-managed session cache
│   ├── config.js               # URLs, constants, env var names
│   │
│   ├── # GWT-RPC core
│   ├── gwt-rpc.js              #   GWT-RPC protocol handler & response parsers
│   ├── rpc-client.js           #   Direct RPC client (--direct mode, no browser)
│   ├── capture-helpers.js      #   Helpers to capture/log GWT-RPC payloads (--capture)
│   │
│   ├── # Browser scraping
│   ├── scraper.js              #   Playwright-based DOM scraper (browser mode)
│   │
│   ├── # Profile
│   ├── profile.js              #   --profile
│   │
│   ├── # Publicaciones (+ add / impacto / citas)
│   ├── publicaciones.js        #   browser scraper
│   ├── publicaciones-cmd.js    #   command routing
│   ├── publicaciones-add.js    #   --add --doi (CrossRef → CVN form)
│   ├── doi-lookup.js           #   CrossRef DOI metadata lookup
│   ├── impacto.js              #   --add-impacto (JCR)
│   ├── impacto-cmd.js
│   ├── citas.js                #   --add-citas (Google Scholar)
│   ├── citas-cmd.js
│   ├── jcr.js                  #   JCR impact-factor lookup
│   ├── google-scholar.js       #   Google Scholar citation scraper
│   │
│   ├── # Other sections (browser scraper + command)
│   ├── congresos.js / congresos-cmd.js
│   ├── divulgacion.js / divulgacion-cmd.js
│   ├── comites.js / comites-cmd.js
│   ├── estancias.js / estancias-cmd.js
│   ├── periodos.js / periodos-cmd.js / periodos-add.js
│   ├── otrosmeritos-cmd.js
│   ├── indicadores-generales-cmd.js
│   ├── texto-libre.js / texto-libre-cmd.js / texto-libre-file.js
│   ├── indice-h-cmd.js
│   ├── actividad-cientifica-cmd.js
│   │
│   └── __tests__/              # node:test unit tests
├── examples/
│   └── periodos.json
└── package.json
```

### How it works

The CVN editor is a **GWT (Google Web Toolkit)** application that uses a custom binary serialization protocol called **GWT-RPC** (not REST/JSON).

**Direct RPC mode** (`--direct`) sends the exact GWT-RPC payloads captured from browser traffic. The response is a `//OK[...]` formatted string containing a serialized Java object graph. Our parser reads the token stream in reverse order and extracts HashMap objects or `CvnRichTextId` controls. Rich-text direct mode is used by `--indicadores-generales` and `--texto-libre`; `--raw` prints the stored HTML while the default output strips basic tags and decodes entities. See [gwt-rpc.md](gwt-rpc.md) for the full developer guide.

To replace the quality indicators through direct RPC, provide either rich HTML
or literal text in a JSON file:

```bash
cvn-cli --indicadores-generales --add --direct \
  --indicadores-file examples/indicadores-generales.json
```

```json
{ "html": "<b>H-Index: 15</b><br/>Otros indicadores..." }
```

Alternatively use `{ "texto": "H-Index: 15\nOtros indicadores..." }`; literal
HTML characters are escaped and line breaks become `<br/>`. Before writing, the
command reads the current rich-text record identifiers from CVN, so identifiers
are never hardcoded.

The free-text CV summary (`--texto-libre`, sections `070.010.000.000` and
`070.050.010.000`) works the same way. The file mirrors the keys returned by
`--texto-libre --json`, and omitted fields are left untouched:

```bash
cvn-cli --texto-libre --add --direct --texto-file examples/texto-libre.json
```

```json
{
  "resumenLibreCurriculum": { "texto": "APORTACIONES CIENTÍFICAS\n..." },
  "otrosMeritosLiderazgo": { "html": "<b>LIDERAZGO</b><br>..." }
}
```

**Browser mode** (default) uses **Playwright** to launch a headless Chromium, inject session cookies, navigate to the CVN editor, and extract form data from the DOM. This is slower but more resilient to format changes and can decode UI-only data like formatted dates.

Cookies are obtained by the companion Chrome extension and saved through its
registered native messaging host. `src/auth.js` validates the extension message
and manages the local cache; it does not read Chrome's private data files.

## Periodos JSON format

`--periodos --add` reads a JSON file describing Quinquenios, Sexenios, and other
activity periods. The schema is versioned (`schema: "cvn-cli.periodos.v1"`).

See [`examples/periodos.json`](examples/periodos.json)
for a complete, tested example. Shape:

```json
{
  "schema": "cvn-cli.periodos.v1",
  "persona": "Persona de Ejemplo",
  "fechaResumen": "2026-07-01",
  "periodos": [
    {
      "nombreActuacion": "Quinquenio",
      "tipoActividad": "Docente",
      "fechaObtencion": "01/03/2006",
      "anioInicio": 2001,
      "anioFinalizacion": 2006,
      "periodoCubierto": 5,
      "calificacion": "Aceptado",
      "entidadAcreditante": "Universidad de Ejemplo",
      "categoriaAsignada": "DEMO-A"
    },
    {
      "nombreActuacion": "Sexenio CNEAI",
      "tipoActividad": "Investigación",
      "fechaObtencion": "01/03/2022",
      "tramoVivo": "Sí"
    }
  ]
}
```

Per-periodo fields:

| Field                | Description                                             |
| -------------------- | ------------------------------------------------------- |
| `nombreActuacion`    | Name of the period (e.g. `Quinquenio`, `Sexenio CNEAI`) |
| `tipoActividad`      | `Docente`, `Investigación` / `Ikerketa`, etc.           |
| `fechaObtencion`     | Date obtained, `dd/mm/yyyy`                             |
| `anioInicio`         | Start year (quinquenios)                                |
| `anioFinalizacion`   | End year (quinquenios)                                  |
| `periodoCubierto`    | Years covered (e.g. `5`)                                |
| `calificacion`       | `Aceptado`, etc.                                        |
| `entidadAcreditante` | Accrediting institution                                 |
| `categoriaAsignada`  | Assigned category code (e.g. `26T`, `27`)               |
| `tramoVivo`          | `Sí` / `No` (sexenios)                                  |

Add all rows at once. Direct mode has been tested live and returns
`persistirBeans response: OK` per row:

```bash
node src/cli.js --periodos --add --direct \
  --periodos-file examples/periodos.json
node src/cli.js --congresos --add --congreso-file examples/congreso.json
node src/cli.js --congresos --add --direct \
  --congreso-file examples/congreso.json
```

## Environment Variables

| Variable         | Required | Default | Description                                           |
| ---------------- | -------- | ------- | ----------------------------------------------------- |
| `CVN_NODE`       | No       | —       | Manual `CVN_NODE` fallback when no cache is present   |
| `CVN_JSESSIONID` | No       | —       | Manual `JSESSIONID` fallback when no cache is present |
| `CVN_HEADLESS`   | No       | `true`  | Set to `false` for visible browser (debugging)        |
| `CVN_SLOW_MO`    | No       | `0`     | Slow down browser actions by N ms (debugging)         |

## Development

```bash
# Fast mode: direct GWT-RPC (no browser)
node src/cli.js --profile --direct
node src/cli.js --situacion --direct
node src/cli.js --formacion --direct
node src/cli.js --docente --direct
node src/cli.js --experiencia-cientifica --direct
node src/cli.js --publicaciones --direct
node src/cli.js --publicaciones --direct --detail
node src/cli.js --congresos --direct
node src/cli.js --divulgacion --direct
node src/cli.js --comites --direct
node src/cli.js --estancias --direct
node src/cli.js --periodos --direct
node src/cli.js --otrosmeritosinv --direct
node src/cli.js --indicadores-generales --direct
node src/cli.js --indice-h --direct
node src/cli.js --actividad-cientifica --direct

# JSON output for programmatic use
node src/cli.js --profile --direct --json
node src/cli.js --situacion --direct --json
node src/cli.js --formacion --direct --json
node src/cli.js --docente --direct --json
node src/cli.js --experiencia-cientifica --direct --json
node src/cli.js --publicaciones --direct --json
node src/cli.js --congresos --direct --json
node src/cli.js --divulgacion --direct --json
node src/cli.js --comites --direct --json

# Adding data
node src/cli.js --publicaciones --add --doi 10.0000/example.001
node src/cli.js --publicaciones --add --direct \
  --publication-file examples/paper.json
node src/cli.js --publicaciones --add-impacto --doi 10.0000/example.001
node src/cli.js --publicaciones --add-citas --doi 10.0000/example.001
node src/cli.js --indice-h --add --source google
node src/cli.js --periodos --add --direct \
  --periodos-file examples/periodos.json

# Rich-text: raw HTML vs. plain text
node src/cli.js --indicadores-generales --direct
node src/cli.js --indicadores-generales --direct --raw

# Browser mode with visible window for debugging
CVN_HEADLESS=false node src/cli.js --profile
node src/cli.js --profile --no-headless

# Browser mode with slow motion (500ms per action)
CVN_SLOW_MO=500 CVN_HEADLESS=false node src/cli.js --profile

# Run tests
npm test
```

## Example data and privacy

Examples, RPC fixtures, names, record identifiers and research summaries in this
repository use fictional sample data. Never commit exported CVs, session cookies,
local profiles, screenshots or raw captures containing personal data. Keep local
exports under `backup/` or `backups/` and review any new fixture before committing.
