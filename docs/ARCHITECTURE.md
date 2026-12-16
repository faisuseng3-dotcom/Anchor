# QueueBar — Arkitektur

Verifierad mot koden 2026-10-18 på grenen `redesign` (HEAD `28040f2`).
Allt i detta dokument är läst ur koden. Avsnitt som inte kunnat verifieras är markerade **OVERIFIERAT**.

---

## 1. Vad systemet är

QueueBar är en **mobil webbapp** som visar köstatus och uppskattad väntetid för 282 barer, pubar och
nattklubbar i Stockholm. Data kommer från användarnas egna rapporter — det finns ingen
extern datakälla för kölängder.

Systemet är i grunden tre saker:

1. En **inmatningsyta** som gör det snabbt att rapportera hur många som står framför dig.
2. En **beräkningsmodell** som omvandlar enstaka opålitliga rapporter till en väntetid med osäkerhet.
3. En **presentationsyta** (karta, lista, flöde) som visar resultatet och hur mycket det går att lita på.

Den svåraste delen är nummer 2. Se [QUEUE_LOGIC.md](QUEUE_LOGIC.md).

---

## 2. Teknisk stack (verifierad)

| Lager | Teknik | Var |
|---|---|---|
| Byggverktyg | Vite 6 | `vite.config.js` |
| Språk | Vanilla JavaScript, ES-moduler, ES5-syntax i kroppen (`var`, `function`) | `src/main.js` |
| Ramverk | **inget** — ingen React, Vue eller Svelte | — |
| Styling | Ren CSS med custom properties | `src/style.css` |
| Karta | `mapbox-gl` 3.x via npm, Mapbox Standard som import `basemap`; karttyp natt, ljus eller satellit (`MAP_STYLES`) | `src/main.js` |
| Databas / API | Supabase (PostgREST + Realtime) via `@supabase/supabase-js` 2.x | `src/main.js` |
| Typsnitt | **Satoshi** för text och siffror (`--font-mono` är samma), från egen domän | `public/satoshi.css`, `scripts/fonts.mjs` |
| Hosting | Vercel: `/krog` → `krog.html`, annars bara filerna (okänd adress får `404.html`), CSP och `Cache-Control: no-store` | `vercel.json` |
| Utvecklingsverktyg | `@frontman-ai/vite` (endast dev) | `vite.config.js` |
| Enhetstester | **Vitest** 5.x, 143 tester | `vitest.config.js`, `tests/` |
| E2E | **Playwright** 1.56, 12 tester | `playwright.config.js`, `e2e/` |
| Spärr före commit | **husky** 9.x — kör `npm run verify` | `.husky/pre-commit` |
| CI | GitHub Actions | `.github/workflows/verify.yml` |

Det finns **ingen linter** och ingen typkontroll. Det är medvetet uppskjutet tills modellen flyttats
till egna filer — se [TESTING.md](TESTING.md) avsnitt 7.

### Andra kodbasen i repot

`QueueBar/` är ett separat **Expo / React Native**-projekt (Expo 57, RN 0.86, `@rnmapbox/maps`).
Det är en **äldre och ofullständig** kopia av appen (senast ändrad 2026-10-05): 22 ställen i stället för 282, och
väntetidsmodellen finns inte alls där. Det är inte produktionskod och delar ingen kod med webbappen.

---

## 3. Filstruktur

```
index.html                  298 rader   Allt DOM-skelett: 5 skärmar, modaler, snabbrapportens ark
src/main.js                4101 rader   HELA applikationen: data, modell, karta, all rendering
src/style.css              1164 rader   Design tokens + alla komponentklasser

tests/harness.js                        Klipper ut de rena funktionerna ur src/main.js
tests/*.test.js             143 tester   Vitest: modell, status, sessioner, historik, sök, venues, lägen, Bäst nu
vitest.config.js                        TZ=Europe/Stockholm — nattgränsen hamnar fel i UTC
e2e/support.js                          Supabase-mock; inget test rör produktionsdatabasen
e2e/app.spec.js             12 tester   Playwright, 390×844: start, feltillstånd, sök, rapport
playwright.config.js                    Startar dev-servern själv, Stockholm-tidszon

scripts/check.js            179 rader   52 strängbaserade kontroller
scripts/fetch-osm-venues.mjs 387 rader  Engångsverktyg: hämtar venue-kandidater från OpenStreetMap
data/venues_candidates.*                Resultat från OSM-körningen. Används INTE av appen.

.husky/pre-commit                       Kör npm run verify före varje commit
.github/workflows/verify.yml            CI: verify + e2e vid varje push
vercel.json                             Deploy-konfiguration
QueueBar/                               Separat, ofullständigt Expo-projekt (ej i produktion)
```

### Startpunkt och körordning

`index.html` laddar `<script type="module" src="/src/main.js">`. Hela `src/main.js` körs som ett
toppnivåskript — det finns ingen `init()`-funktion och ingen `DOMContentLoaded`-väntan. Ordningen är:

1. Importer (`mapbox-gl`, `supabase-js`, `./style.css`)
2. Mapbox-token sätts, `map` skapas (`src/main.js`)
3. Supabase-klient skapas (`src/main.js`)
4. `VENUES`-arrayen definieras (`src/main.js`)
5. Alla funktioner deklareras (hissas, så ordningen spelar ingen roll)
6. **`loadReports().then(loadHistoricalPatterns).then(loadHistoricalRates)`** (`src/main.js`)
7. `setInterval`: pollning av `loadReports` (var 30 s utan Realtime eller efter ett fel, varannan minut annars; direkt vid `online`),
   `loadHistoricalPatterns` + `loadHistoricalRates` var 30 min
8. `subscribeToReports()` — Realtime-prenumeration; en händelse ger en samlad `loadReports()` 1–4 s senare
9. `updateProfileStats()`, `filterReportList()`, `checkConsent()`
10. `Object.assign(window, {...})` exponerar 39 funktioner (`src/main.js`)

Steg 10 är **nödvändigt**: HTML-strängarna använder inline `onclick`, och ES-moduler har inget
globalt scope. Lägger du till en ny `onclick`-handler måste den läggas till i det objektet,
annars kastar klicket `ReferenceError`.

---

## 4. Navigation

Det finns ingen router. `showScreen(name)` (`src/main.js`) växlar klassen `.active` mellan fem
`<section>`-element i `index.html`:

| Skärm | Element | Ansvar |
|---|---|---|
| Hem | `#screen-home` | Mapbox-karta, sök, "Bäst nu"; valt ställe som kapsel vid pillen |
| Utforska | `#screen-explore` | "Stockholm just nu"-widget + sorterad lista med alla ställen |
| Live | `#screen-live` | Kronologiskt rapportflöde grupperat per ställe |
| Rapportera | `#screen-report` | Tre steg: välj ställe → välj antal framför → bekräftelse |
| Profil | `#screen-profile` | Poäng, nivå, streak, märken, radera data |

URL:en ändras inte vid skärmbyte. Konsekvens: **inget bakåtsteg, inga djuplänkar, ingen
delningsbar vy.** `?testdata=true` är den enda URL-parameter som läses.

---

## 5. Dataflöde

```mermaid
flowchart TD
    subgraph Klient["Webbläsaren"]
        VENUES["VENUES<br/>316 objekt hårdkodade, 34 dolda<br/>src/main.js"]
        AR["allReports<br/>global array"]
        LS["localStorage<br/>qb_user_id, qb_queue_session,<br/>qb_on_my_way, qb_testdata,<br/>qb_favorites, qb_consent"]
    end

    subgraph DB["Supabase (EU)"]
        REPORTS[("reports")]
        FAV[("favorites<br/>används inte längre")]
        PROF[("user_profiles")]
        OMW[("on_my_way<br/>endast via RPC")]
    end

    REPORTS -->|"select *, expires_at >= nu<br/>limit 1000"| LR["loadReports()"]
    LR --> AR
    TD["injectTestData()<br/>48 falska rapporter"] -.->|"endast om testDataEnabled()"| AR

    AR --> EW["estimateWait()<br/>väntetid + osäkerhet"]
    VENUES --> EW
    HR["_historicalRates<br/>loadHistoricalRates()"] --> EW
    REPORTS -->|"queue_session not null<br/>8 veckor, limit 1000"| HR

    EW --> CS["computeStatus()"]
    EW --> VWT["venueWaitText()"]

    CS --> MAP["Mapbox-lager<br/>updateMapStatuses()"]
    VWT --> MAP
    CS --> EXP["renderExploreVenues()"]
    VWT --> EXP
    CS --> LIVE["renderLiveFeed()"]
    VWT --> LIVE

    RPT["submitReport()<br/>submitSessionReport()"] -->|insert| REPORTS
    RPT --> LS
    REPORTS -.->|"Realtime: varje INSERT<br/>→ hela loadReports() igen"| LR
    OMW -->|"rpc on_my_way_counts()"| OMWC["_omwCounts<br/>visas vid ≥3"]
```

### Den enda sanningskällan för väntetid

Varje skärm som visar en väntetid går genom **`venueWaitText(venueId)`** (`src/main.js`),
som anropar `estimateWait()` och formaterar med `formatWait()`. Det finns ingen andra väg.
Det är den viktigaste arkitektoniska egenskapen i appen och den ska bevaras.

`getStatusLabel()` (`src/main.js`) returnerar fasta strängar (`'~15 min'`, `'~25 min'`,
`'30+ min'`) och används **endast** som reserv när en rapport saknar `people_ahead` — alltså bara
för rapporter skapade före att `people_ahead` infördes.

---

## 6. Modulernas ansvar inuti `src/main.js`

Filen har inga moduler, men den har tydliga avsnitt.

Filen är indelad med kommentarrubriker av formen `// ── Rubrik ───`. **Sök på rubriken, inte på
radnummer** — en enda commit kan flytta allt nedanför sig. Kör
`grep -n "── " src/main.js` för den aktuella kartan.

| Avsnittsrubrik | Ansvar | Rena funktioner? |
|---|---|---|
| *(ingen rubrik)* | Importer | — |
| `PWA install prompt` | Installationsprompt | nej |
| `Navigation initieras ALLRA FÖRST` | `showScreen` | nej (DOM) |
| `Mapbox token` | Token sätts | — |
| `Supabase` | Klienten skapas | nej |
| `Feltoast` | Felvisning, återanslutning | nej |
| `Data och hjälpfunktioner` | `VENUES` (316 ställen) + `HIDDEN_VENUES` (34 dolda) | data / ja |
| **`Väntetid = kölängd ÷ köns hastighet`** | **Väntetidsmodellen** — `estimateWait`, `sessionRates`, `formatWait`, `waitToStatus`, `computeStatus`, `historicalRateFor`, `forecastWait` | **ja** |
| *(efter modellen)* | `escapeHtml`, `timeAgo`, toast | delvis |
| `Dela (Share)` | `shareVenue` | nej |
| *(venue-kort, hemskärm)* | Kort, "Bäst nu"-kortet (`renderBestNowCard`) | nej (DOM) |
| `Kartans inline-sökning` | Sökfält över kartan | nej (DOM) |
| `Karta` | Mapbox: init, ikoner, lager, kluster, pulsanimation | nej |
| `Supabase-funktioner` | `loadReports`, skelett, felläge, testdata, `submitReport` | nej |
| `Kö-session` | `submitSessionReport`, uppföljningar, "Jag är inne" | nej |
| `Historiska mönster` | `loadHistoricalPatterns` | nej |
| `Historisk dörrtakt + kalibrering` | `loadHistoricalRates`, `computeCalibration` | delvis |
| `Favoriter` / `Consent` / `Onboarding` | localStorage + modaler | nej |
| `Dataradering` | `deleteAllUserData` | nej |
| **`Gemensam fuzzy-sökning`** | `venueScore`, `venueSearch` | **ja** |
| `Utforska` | Filter, rader, `computeExploreSummary` | delvis |
| `Färskhetsrad` | `exsumText`, `renderExploreSummary` | delvis |
| *(efter Utforska)* | `isClosed`, `isAtVenue`, `isFarFrom`, `othersOnWay`; `computeBestNow`: "Bäst nu" rangordnat efter tid tills du är inne (gångtid + kötid, +5 min för data 15–30 min gammal), utan ställen >40 min bort eller som stänger för tidigt | delvis |
| `Live-feed` | `_liveRowHtml`, `renderLiveFeed` | nej |
| `På väg` | Banner, RPC-synk | nej |
| `Rapportera` / `Snabbrapport` | De tre stegen, bottom sheet | nej |
| `Profil` | Poäng, nivå, streak, märken | nej |
| *(sist i filen)* | `Object.assign(window, …)` — **39 funktioner** | — |

**Konsekvens för utveckling:** de rena funktionerna under `Väntetid = kölängd ÷ köns hastighet` och
`Gemensam fuzzy-sökning` är den enda
koden som kan enhetstestas utan en webbläsare. De är också de som betyder mest. Se
[TESTING.md](TESTING.md).

---

## 7. Externa beroenden och flaskhalsar

| Beroende | Används för | Vad händer om det fallerar |
|---|---|---|
| Supabase REST | Läsa och skriva rapporter | `_loadState` sätts till `'error'` och `renderLoadFailure()` kör, som ritar om allt via `renderReports()` så att raderna åldras under varningen. Finns rapporter kvar behålls de med varningen "siffrorna kan vara gamla"; finns inga visas felläge. `loadReports` har sekvensnummer (ett äldre svar skriver inte över ett nyare) och 15 s timeout. Se [TESTING.md](TESTING.md) avsnitt 4 |
| Supabase Realtime | Omedelbar uppdatering | Tyst. Pollningen går då var 30 s i stället för varannan minut. Efter ett läsfel pollas var 30 s även om kanalen säger SUBSCRIBED |
| Supabase RPC `on_my_way_counts` | "På väg"-räknare | Varning i konsolen, räknaren visas inte |
| ~~Supabase RPC `increment_points`~~ | Anropen borttagna — funktionen fanns inte. Poäng räknas klientsidan | — |
| Mapbox Styles/Tiles | Kartan | `showMapError()` visar ett felläge. **Verifierat fungerande.** |
| Fontshare (Satoshi), bara vid bygget | `scripts/fonts.mjs` hämtar filerna | Bygget stoppar med ett fel; användarna når aldrig Fontshare |

### Verkliga flaskhalsar

1. **Varje rapport läses om av alla klienter** (`subscribeToReports`) — en realtime-händelse ger en
   `loadReports()` per ansluten klient. En skur samlas till en läsning och sprids över 1–4 s, men
   lasten växer fortfarande med antalet samtidiga användare. `loadReports` läser upp till 1000
   icke-utgångna rapporter (≤45 min) och varnar i konsolen om `count` är större.
2. **2,2 MB JS / 628 kB gzip i produktionsbygget** — nästan allt är `mapbox-gl`. Målgruppen står
   utomhus på mobilnät klockan 23.
3. **Ingen kodavdelning** — `src/main.js` måste läsas i sin helhet för varje ändring, av människa
   som av AI-verktyg.

---

## 8. Hur UI kopplas till logiken

Mönstret är genomgående detsamma och ska följas:

```
tillstånd (allReports, VENUES, localStorage)
   → ren beräkning (estimateWait, computeStatus, venueSearch)
   → HTML-sträng byggd med + -konkatenering
   → element.innerHTML = sträng
   → inline onclick="funktionsnamn(...)" → window-exponerad funktion
```

**Två regler som följer av mönstret:**

1. All text som kommer från databasen måste gå genom `escapeHtml()` innan den hamnar i en
   HTML-sträng. Det gäller idag `venue_name` (`src/main.js`).
2. `venue_id` placeras oescapat i `onclick`-attribut. Det är säkert **endast** därför att
   `loadReports` filtrerar bort rapporter för okända ställen (`src/main.js`). Tas det filtret
   bort öppnas en XSS-väg. Filtret är en säkerhetsmekanism, inte en städning.

---

## 9. Vad som inte kunnat verifieras

**OVERIFIERAT — databasens faktiska tillstånd.** Repot innehåller ingen SQL, inga migrationer och
ingen schemadefinition. Hela datamodellen, alla RLS-policyer, alla triggrar och alla RPC-funktioner
finns bara i Supabase-projektets webbgränssnitt. De är varken versionshanterade eller granskningsbara
från koden. Allt i [DATA_MODEL.md](DATA_MODEL.md) är härlett ur anropen i `src/main.js`.

Försök att läsa PostgREST-schemat direkt misslyckades: Supabase-domänen är inte tillåten i den
nuvarande utvecklingsmiljöns nätverkspolicy.
