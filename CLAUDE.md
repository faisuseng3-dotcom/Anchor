# Qbar (tidigare QueueBar) — Claude Project Memory

## Vad projektet är

Mobil webbapp som visar köstatus och uppskattad väntetid för **282 barer, pubar och nattklubbar** i
Stockholm (alla som finns i OpenStreetMap, se `VENUES`). All data kommer från användarnas egna rapporter — det finns ingen extern
datakälla för kölängder.

Den svåraste uppgiften i projektet är att omvandla enstaka opålitliga människorapporter till en
siffra som går att lita på klockan 23:00. Allt annat är underordnat det.

**Namnet är Qbar.** Allt användaren ser säger Qbar. Kontakt: `qbar.info1@gmail.com` (queuebar.se är inte registrerad).
Kvar som QueueBar: Vercel-projektet `anchor-queuebar` (och dess gamla adress), `[QueueBar]`-prefixet i konsolloggar och
mappen `QueueBar/` (Expo-projektet).

**Introt** (`#splash` + inline-skript i `index.html`, blocket "Intro" i `src/style.css`): martiniglaset ur appikonen
(samma geometri som `public/favicon.svg`, ljust på mörkt) ritas i ett drag: benet nerifrån och upp, sedan glaset åt
vänster och runt till en triangel. Foten glider in, oliven med tandpetaren faller i och landar där den sitter i loggan,
sedan tonar "Qbar" och sloganen fram, ~2,1 s. En gång per session (`sessionStorage` `qb_splash`), hoppas över vid
tryck, stilla logga vid `prefers-reduced-motion`. E2E-testerna hoppar över det i `skipOnboarding`.

Produktion: `qbar-app.vercel.app` (adressen som delas). `anchor-queuebar.vercel.app` är samma deploy och finns kvar:
gamla länkar, krogsidans inloggning (Supabase Redirect URLs) och användarnas sparade data (localStorage gäller per
adress). Använd **aldrig** en Vercel-URL med slumpkod i mitten — de är frysta ögonblicksbilder.

**Hemsidan** `www.qbar.se` (`qbar.se` skickas dit med 308): `start.html`, ren HTML med ett litet inline-skript (fast
betaknapp, dela-knapp, källa), bilder i `src/site/` (AVIF med JPEG som reserv), JSON-LD (Organization, MobileApplication,
FAQPage: håll FAQ:n i samma text som den synliga). Vercel Web Analytics (`/_vercel/insights/script.js`) räknar först när
det slagits på i Vercel → Analytics. Alla betaknappar går till `/beta` (307 till TestFlight i `vercel.json`).
**Källor:** `/k/<källa>` (t.ex. `/k/ig`, `/k/<kår>`) visar samma sida med noindex, och knapparna går då till
`/beta/<källa>`, som går till samma TestFlight-länk tills en egen redirect för källan läggs ovanför `/beta/:kalla`
(en extern TestFlight-grupp per källa ger anmälningar per källa i App Store Connect). Inga kårnamn utan kårens ja.
På www skickas appens vägar (`/index.html`, `/krog`, `/ko/:id`, `/inne/:id`) till qbar-app.vercel.app.
**Exempelläget** (`?demo`, `IS_DEMO` i `src/main.js`): hjälten på hemsidan visar `qbar-app.vercel.app/?demo=1` (på
qbar.se; lokalt och på förhandsadresser `/?demo=1` på samma adress, annars blir rutan vit av `frame-ancestors`) i en
iframe direkt i sidan som en iPhone (ritad i 393 × 852 och skalad till telefonens bredd, med hemsidans statusrad, Dynamic
Island och hemstreck; `html.qb-demo` sätter `--safe-top: 59px` och `--safe-bottom: 34px`, appens CSS läser kanterna bara
via `--safe-top`/`--safe-bottom`, aldrig `env()` direkt), laddad efter sidans `load`. Kostar ~1,2 MB
och en Mapbox-kartladdning per besök, och Lighthouse-TBT ~550 ms. Testdatan med påhittade namn och adressen "Påhittat ställe"
(`DEMO_NAMES`, samma som `scripts/screenshots.mjs`), Supabase-klientens fetch svarar tomt och realtime startar inte, så
inget läses eller skickas. Gränssnittet är appens eget; tryck på Rapportera, Profil, kortets knappar, Dela och Anmäl stoppas med en ruta (`DEMO_BLOCKED` i `src/main.js`),
inget intro, samtycke, rundtur, service worker eller historiksteg. `vercel.json`: bara dokument med `?demo` får ramas
in, och bara av www.qbar.se (`frame-ancestors`, inget X-Frame-Options); www har `frame-src https://qbar-app.vercel.app`.
Sitemap och robots pekar på www.qbar.se; `vercel.json` ger alla andra värdar `noindex` och `no-store` (hemsidan får
Vercels standardcache, så bakåtknappen fungerar).
`middleware.js` (Vercel Routing Middleware, `matcher: '/'`) visar `start.html` på `/` bara för värdarna qbar.se och
www.qbar.se; på vercel-adresserna är `/` appen som förut. Domänen är registrerad hos Loopia (2026-12-16) med Vercels
namnservrar och Vercel DNS, utan DNSSEC. Lägg inte appen på qbar.se förrän Mapbox-token "Qbar webb" tillåter domänen.

## Läget 2026-12-10: var koden finns, funktioner och system

**Aktuell kod = branchen `frontman-latest` i `~/Desktop/fm-wt`.** Den andra utcheckningen,
`~/Desktop/anchormyfinances1/Anchor` (branch `main`), står kvar i oktober och har en gammal CLAUDE.md om "QueueBar, 28
barer". `origin/main` är bygge 8 (2026-12-02). Läser du något som säger 28 ställen, Expo eller "ingen iOS-app" är det
den gamla koden. Pusha inte till `main` för att "uppdatera" den: Xcode Cloud bygger vid varje push dit (`store/APP_STORE.md`).

**Plattformar:** webben (`qbar-app.vercel.app`) och iOS-appen (Capacitor, `se.qbar.app`), samma bygge. Senaste iOS-bygge
**1.0 (11)** i TestFlight 2026-12-09, inte inskickat till App Review. Krogarnas egen sida är `krog.html`.

**Skärmar** (menyn nertill: Karta · Lista · Rapportera · Live, Profil via knappen på kartan):

| Skärm | Vad den gör |
|---|---|
| Karta | Mapbox 3D (Natt/Ljus/Satellit), ikoner utzoomat och pillar med väntetid inzoomat, "Bäst nu"-kortet, områdesknappar, Barer/Klubbar, Öppet nu, sök med områden och platser, vridning med kompass, din position |
| Lista | Alla synliga ställen sorterade efter färskhet och kö, färskhetsraden, filter (status, typ, Öppet nu, Mina ställen, Närmast) |
| Venue-kapseln | Växer ur pillen på kartan, fälls ut under raden i Lista/Live: väntetid, underlag, öppettider, "N på väg", "N kom inte in", prognos, köstart, publik, "Från stället ✓", Rapportera/Jag ska dit/Vägbeskrivning/Dela/☆/🔔 |
| Rapportera | Tre steg: ställe → antal framför (1–9, 10–24, 25–49, 50+, Ingen kö) → tack; startar en kö-session med uppföljningar, "Jag är inne", "Kom inte in", "Gav upp" |
| Live | Realtidsflöde av rapporter |
| Profil | Notiser, Publik (kön, frivilligt), Ångra senaste rapport, Radera min data, "Så funkar Qbar" (rundturen), integritet, dolt testläge |

**System:**

- **Väntetidsmodellen** (`estimateWait` → `venueWaitText`): median av rapporternas intervall, dörrtakt ur kö-sessioner
  (kvällen → historik samma veckodag → `venue.pace`), minuter bara med ≥3 överens **och** mätt takt, annars antalet.
  Finns också i SQL (`qbar_*`) för notiserna och krogsidan; `tests/krog.test.js` larmar om de glider isär
- **Supabase:** `reports` (aktiva 45 min för anon, RLS + `reports_guard`), `reports_archive` (gallras efter 90 dagar,
  pg_cron `qbar-gallring`), `venues`, `push_subscriptions`, `venue_accounts`/`venue_notes` (krogar), `crowd_entries`
  (publiken, 1 h), `queue_dwells` (kömätningen, utan id), `door_ticks`, `venue_calibration`, `venue_views`,
  `venue_rewards`, `venue_beacons`, `attest_keys`. RPC:er: `on_my_way_counts`, `delete_my_data`, `delete_my_report`,
  `my_reports`, `report_history`, `venue_stats`, `crowd_add`/`crowd_mix`, `save_push_subscription`, `dwell_*`,
  `queue_live`, `venues_to_check`, `door_tick`/`door_rates`, `my_impact`, `my_rewards`. Edge Function `app-attest`.
  30 migreringar i `supabase/migrations/`
- **Notiser:** Edge Function `supabase/functions/notify-favorites` (databas-webhook vid ny rapport) för favoriter och
  "Säg till när kön är kort"; web push, i iOS-appen dold tills APNs finns. Lokal påminnelse i kön via
  `@capacitor/local-notifications`
- **Qbar för krogar:** e-postinloggning, statistik ur `venue_stats()`, egen rad som syns i appen, demokonto med pg_cron `qbar-demo`
- **Data på enheten:** anonymt id, favoriter, kö-session, "på väg", sparad rapport utan täckning, inställningar (allt `qb_*` i localStorage)

Detaljerna för varje del står under "Mönster från tidigare sessioner" nedan.

## Teknisk stack (verifierad 2026-12-10)

| | |
|---|---|
| Bygge | **Vite 6**, inget ramverk, ingen TypeScript |
| Kod | `src/main.js` (5 581 rader), `src/style.css` (1 274 rader), `index.html` (383 rader); krogsidan `krog.html` + `src/krog.js` + `src/krog.css` |
| iOS | Capacitor 8 (`@capacitor/ios`, `geolocation`, `local-notifications`) runt samma Vite-bygge |
| Karta | `mapbox-gl` 3.x **via npm**, Mapbox Standard (3D) med karttyp Natt, Ljus eller Satellit, centrum `[18.0686, 59.3293]` |
| Data | Supabase (PostgREST + Realtime) via `@supabase/supabase-js` 2.x |
| Typsnitt | **Satoshi** för text och siffror, från egen domän (`public/satoshi.css`; filerna hämtas av `scripts/fonts.mjs` före dev och bygge, checkas inte in: licensen förbjuder spridning) |
| Hosting | Vercel |
| Utvecklingsverktyg | `@frontman-ai/vite` (endast dev) |

`QueueBar/` i repot är ett **separat, övergivet Expo-projekt** (senast ändrat 2026-10-05) — 22 ställen i stället för
282 och ingen väntetidsmodell. Det är inte produktion, inte iOS-appen och delar ingen kod. Rör det inte om uppgiften
handlar om appen.

## Arkitektur i korthet

Appens logik ligger i **en fil**: `src/main.js`. Dela inte upp den utan att fråga först. Utanför den: krogsidan
(`src/krog.js`), notiserna (`supabase/functions/notify-favorites`) och modellens SQL-kopia (`supabase/migrations/`).

```
index.html  →  <script type="module" src="/src/main.js">
               ↓
VENUES (316 hårdkodade objekt, 282 synliga)  +  allReports (från Supabase)
               ↓
estimateWait()  →  formatWait()  →  venueWaitText()
               ↓
karta · Utforska · Live · venue-kort   (alla via samma funktion)
```

**Skärmar:** `#screen-home` (karta), `#screen-explore` (lista), `#screen-live` (flöde),
`#screen-report` (tre steg), `#screen-profile`. Växlas av `showScreen()` — ingen router, URL:en
ändras inte.

**Kritiskt:** HTML byggs som strängar med inline `onclick`. ES-moduler har inget globalt scope, så
varje funktion som används i en `onclick` **måste** läggas till i `Object.assign(window, {...})`
längst ned i `src/main.js`. Annars kastar klicket `ReferenceError`.

## Var logiken finns

Sök på funktionsnamnet — **inte på radnummer.** Dokumentationen innehöll tidigare radnummer och de
blev felaktiga inom ett dygn när en commit tog bort 158 rader. Använd
`grep -n "function estimateWait" src/main.js`.

| Vad | Funktioner |
|---|---|
| **Väntetidsmodellen** | `estimateWait`, `sessionRates`, `measureQueueRates`, `setWaitRange`, `formatWait`, `waitToStatus`, `computeStatus`, `historicalRateFor`, `forecastWait`, `aheadBucket`, `median` — ett sammanhängande block mellan `PACE_RATE` och `getStatusLabel` |
| Venue-data | `VENUES` — 316 objekt: de 28 ursprungliga + alla bar/pub/nightclub i OpenStreetMap (`scripts/fetch-osm-venues.mjs`) + 15 tillagda för hand (John Scott’s Kungsgatan och Kungsträdgården, 13 klubbar 2026-11-20), minus 7 stängda för gott; 34 dolda via `HIDDEN_VENUES`. Nytt ställe: kör `node scripts/venue-names.mjs` (notisernas namn och `supabase/venues.sql`) och kör `venues.sql` mot databasen: `reports_guard` nekar ställen som inte finns i tabellen `venues`. Ändring = deploy + `venues.sql` |
| Supabase-läsning | `loadReports` — alla icke-utgångna rapporter (≤45 min, tak 1000) |
| Rapportering | `submitReport`, `submitSessionReport`, `submitQueueFollowup`, `queueSessionEntered` |
| Historisk dörrtakt | `loadHistoricalRates`, `historicalRateFor`, `nightKey` |
| Kalibrering | `computeCalibration` — skriv `qbCalibration()` i konsolen |
| Karta och lager | mellan `showMapError` och `getUserId`: `registerTypePins`, `addTypePin`, `updateMapStatuses` |
| Utforska-summering | `computeExploreSummary`, `exsumText`, `renderExploreSummary` |
| "Bäst nu" | `computeBestNow`, `renderBestNowCard` — kartans kort, listans fästa rad och den blå ramen |
| Sökning | `venueScore`, `venueSearch`, `_searchNorm` |
| XSS-skydd | `escapeHtml` — fyra anropsställen |

### Den enda vägen till en väntetid

Varje väntetid på varje skärm går genom **`venueWaitText(venueId)`**. Det finns ingen
annan väg och det ska förbli så. Den väljer text med `estimateText(est)`: minuter (`formatWait`) bara när minst 3
nät är överens **och** dörrens takt är mätt, i kväll eller tidigare kvällar (`source` inte `'estimate'`); annars antalet
(`reportedText`, "25–49 i kö"). Startgissningen per `venue.pace` ger aldrig minuter på skärmen, bara status (färg) och
rangordning. Samma regel i `qbar_estimate` (`p_rate_known`, `20261203020000_minutes_need_rate.sql`).
`getStatusLabel()` ger fasta strängar och är **bara** reserv för gamla rapporter utan `people_ahead`.

## Kommandon

```bash
npm run verify             # tester + kontroller + bygge — körs automatiskt före varje commit
npm test                   # 246 enhetstester (Vitest, 15 filer); Swift-reglerna: bash scripts/check-ios-rules.sh
npm run test:watch         # kör om vid varje sparning
npm run e2e                # 22 webbläsartester (Playwright) — kräver en webbläsare, se nedan
npm run dev                # Vite på http://localhost:5173
npm run dev + ?testdata=true   # med 52 testrapporter för 17 ställen (5 med minuter, resten vita)
npm run ios                # bygger, kopierar till ios/ (Capacitor) och öppnar Xcode
```

**iOS-appen** (för App Store; **läget, vad som är kvar före inskick och hur man bygger och laddar upp står överst i
`store/APP_STORE.md`**, liksom texter, skärmbilder, integritetssvar och granskningsanteckningar) är Capacitor runt samma bygge: `capacitor.config.json` (bundle-id `se.qbar.app`) och
`ios/`. Bara iPhone, bara stående, alltid mörkt läge; platstexten står i `ios/App/App/Info.plist`. Ikonen är
`favicon.svg` utan rundade hörn, 1024 px utan alfakanal. `IS_NATIVE_APP` i `src/main.js` döljer det som bara gäller
webben. Platsen går i appen via `@capacitor/geolocation` (`startLocation`): WebKits `navigator.geolocation` frågade
en gång till efter iOS, som "localhost vill använda din nuvarande plats". Länkar med `target="_blank"` öppnas av iOS
utanför appen och fungerar inte för egna sidor (`capacitor://localhost/...`): länka egna sidor utan `_blank`. Externa
adresser i appen: `location.href` (Capacitor skickar dem till Safari/Google Maps); `window.open` fungerar bara i ett
tryck. "Dela" delar `QBAR_URL`, inte `location.origin` (som i appen är `capacitor://localhost`)

`npm run verify` är `vitest run && node scripts/check.js && vite build`. Kör det, inte delarna var
för sig.

**Spärren före commit kör `npm run verify` automatiskt** (husky, `.husky/pre-commit`). Den sätts upp
av `npm install` — du behöver inte göra något. Tar ~15 sekunder. `--no-verify` hoppar över den; gör
det bara när du vet varför.

**CI** kör samma kedja plus E2E vid varje push (`.github/workflows/verify.yml`). Det är den enda
kontrollen som inte går att hoppa över.

**E2E-testerna ingår inte i `verify`** eftersom de kräver en webbläsarbinär. Första gången:

```bash
npx playwright install chromium
```

De tre kontrollerna gör olika saker och ersätter inte varandra:

- **`vitest`** testar att de rena funktionerna **räknar rätt**. Täcker väntetidsmodellen,
  kö-sessionerna, historiken, sökningen, `VENUES`-integriteten och inläsningslägena. Testerna läser
  funktionerna ur `src/main.js` via `tests/harness.js` — **ingen kod har flyttats för att möjliggöra
  dem.**
- **`check.js`** söker efter textsträngar och kontrollerar att funktioner och konventioner
  **finns**. Den upptäcker att något raderats, aldrig att något räknar fel. Den första kontrollen
  i filen letar efter **git-difftext incheckad som källkod** — se nedan.
- **`playwright`** kör appen i en riktig webbläsare på 390×844 med mockad Supabase. Täcker det som
  bara syns i DOM: att listan renderar, att feltillstånden ser olika ut, att sök och venue-kort
  fungerar, och att en rapport skickas med rätt fält.

**Ingen linter finns.** ESLint på en 4 500-radersfil i ES5-stil skulle ge hundratals varningar och
kräva konfigurationsbeslut som ingen tagit. Det är medvetet uppskjutet, inte förbisett.

Se [docs/TESTING.md](docs/TESTING.md).

## Difftext får aldrig checkas in som källkod

Den 19 oktober ersattes alla 3 198 rader i `src/main.js` med **patch-texten** som skulle appliceras
på filen. Filen blev en 47-radig unified diff, `vite build` dog på rad 1, och Vercels
produktionsdeploy fallerade. Rollup läste `--- a/src/main.js` som en dekrementoperator.

Första kontrollen i `scripts/check.js` letar nu efter fyra signaturer i alla `.js`, `.mjs`, `.cjs`,
`.css`, `.html` och `.json` under repot:

```
diff --git a/…          "---" följt av "+++" på nästa rad
@@ …                    index <sha>..<sha>
```

`.md` och `.yml` skannas **inte** — `---` är en vågrät linje i Markdown och en dokumentavgränsare i
YAML, så de skulle ge falska träffar.

`vite build` fångar också felet, men först när något kör bygget, och svarar med en rollup-stacktrace.
Den här kontrollen är billigare, namnger filen och signalen, och täcker varje källfil i stället för
bara de som nås från ingångspunkten.

**Fem tester i `tests/sessions.test.js`** skyddar mot att "Ingen kö" åter blir en uppmätt dörrtakt
på noll. Fallerar något av dem är vakten `aheadBucket(first.people_ahead).width > 0` borta.
**Nio tester i `tests/loadstate.test.js`** plus tre i `e2e/app.spec.js` skyddar mot att ett
serverfel åter ser ut som en tyst kväll.

## Fyra inläsningslägen — de får aldrig slås samman

`_loadState` är `'loading' | 'ok' | 'error'` och sätts i `loadReports`. Utan den kan en tom vy inte
skilja "inga rapporter i Stockholm" från "vi nådde inte servern", och då blir ett serverfel en lugn
kväll. Verifierat i webbläsare:

| Läge | Färskhetsraden | Live-flödets underrad | Rader |
|---|---|---|---|
| Tom databas | "Inga rapporter än de senaste 45 minuterna." | "Inga rapporter senaste 45 min" | alla |
| **Fel, ingen data** | "Får ingen kontakt" + röd prick | "Ingen kontakt" | 0, felläge |
| **Fel, data kvar** | "Får ingen kontakt · köerna kan vara gamla" + prick | "Ingen kontakt · kan vara gammalt" | alla **behållna** |
| Normalt | "17 ställen rapporterade senaste 45 min · senast för 3 min sedan" (räknar bara öppna ställen) | "17 ställen · 45 min" | alla |

Två regler som följer av det:

- **`exsumText(d, state)` tar tillståndet som argument, inte från en global.** Det är därför den är
  ren och testbar utan DOM. Görs den om till att läsa `_loadState` direkt försvinner testerna.
- **`renderLoadFailure()` kastar inte bort data som redan finns.** Att tömma en fungerande lista
  för att en enda pollning missade är sämre än att visa den med en varning. `showExploreError()`
  körs bara när `allReports` är tom.

**Testdata:** `?testdata=true` i URL:en, **Alt + 2** (Option + 2 på Mac; ignoreras i textfält där det skriver "@")
eller **fem snabba tryck på rubriken "Profil"** (högst 0,6 s mellan trycken; påslaget frågar först med `confirm`, eftersom
vanliga användare slog på det av misstag). Telefoner och App Store-granskaren saknar de två första. Växlar
`qb_testdata` i localStorage och laddar om. Av som standard —
produktionen visar aldrig falska rapporter. **Verifiera alltid med testdata innan arbete
rapporteras klart.**

## Produkttänkande (gäller alla uppgifter)

QueueBar används klockan 23:00, i dåligt ljus, under social press. Tillämpa fintechs precision och
ärlighet på den situationen — men få det inte att se ut som en bankapp.

Agera som en självständig produktdesigner. Ifrågasätt svaga förslag, bilda en egen uppfattning,
laga rätt sak. Ladda **`/fintech-product-thinking`** för hela ramverket.

- Varje siffra på skärmen kommer från verklig data — aldrig en platshållare
- Kommunicera osäkerhet ärligt: "~15 min", inte "15 min". Gammal data ska **se** gammal ut
- Det viktigaste (köstatus, väntetid) har alltid mest visuell tyngd
- Läsbart på armlängds avstånd i svag belysning — minst 13 px brödtext, hög kontrast
- Tillstånden ska vara kompletta: tom, gammal, fel — dölj aldrig att data saknas
- Ifrågasätt redundans innan du lägger till något nytt

## Designprinciper (ej förhandlingsbara)

1. **DATA FÖRST** — verkliga siffror, aldrig platshållare
2. **HIERARKI I ALLT** — viktigast info får mest visuell tyngd
3. **SIFFROR ÄR KUNG** — mätvärden 22 px+/700, etiketter 10–12 px
4. **KONSISTENS** — matcha befintliga mönster innan du hittar på nya
5. **REDUNDANS ÄR FÖRBJUDEN** — visar två element samma sak, ta bort ett
6. **BORDER INTE SKUGGA** — `1px solid rgba(255,255,255,0.09)`, `border-color` vid hover,
   ingen `box-shadow` på kort

Fullständigt designsystem: **`/premium-design`**.

## Färger (verifierade i koden)

Definierade som CSS-variabler i `src/style.css:` `--status-*`, och i JS i `getStatusColor()`
(`src/main.js`).

| Status | Hex | Betyder |
|---|---|---|
| `none` / free | `#34E07F` | ingen kö |
| `short` | `#FFD23F` | under 18 min |
| `medium` | `#FF8A3D` | 18–30 min |
| `long` | `#FF4D5E` | över 30 min, eller "Fullt" |
| `few` | `#FFFFFF` | helvit och fylld: rapporter finns, men färre än 3 personer är överens ("10–25 i kö", inga minuter). Ingen glöd och tonas inte vid ålder, för tonat vitt blir grått som "ingen data" |
| `unknown` | `#55555B` | ingen data |

**`getStatusColor()` är enda källan i JS** och har samma värden som CSS `--status-*`. `STATUS_COLORS` är borta;
`PIN_STATUS_COLORS` (kartnålarna) läser från `getStatusColor()`. `#85858A` är `--text-muted` — en **textfärg**
(streck "–", namn utan data), inte en status. Lägg inte till en andra källa.

## Viktiga CSS-klasser

- **Textstorlek skrivs `calc(N * var(--u))`, aldrig `Npx`** (`font-size` och `font`-förkortningen). `--u` är 1 px som
  standard och växer med iPhonens textstorlek (Dynamic Type, högst 1,5 gånger). En ny `font-size: 15px` växer inte
  med. Undantag: introts text (`.splash-name`, `.splash-slogan`), som har fast storlek mot loggan
- `.erow` — venue-rad i Utforska · `.erow--empty` — ingen data · `.erow--stale` — 15–45 min · `.erow--closed` — stängt.
  Raden är neutral: statusen syns bara i den färgade siffran till höger. Ingen färgad kant, ingen tonad bakgrund
- `.erow-pulse-dot` — stilla röd punkt vid lång kö
- `.exsum-line` — färskhetsraden i Utforska ("17 ställen rapporterade senaste 45 min · senast för 3 min sedan")
- `.venue-group` — grupperad container med `1px solid rgba(255,255,255,0.09)`
- `.qs-*` — kö-sessionsbanner · `.tl-*` — Live-flödets rader
- `.toast` — texten **måste** vara `var(--bg-primary)`, bakgrunden är `--text-primary`

## Ingenjörsprinciper

- **Förstå innan du ändrar** — följ dataflödet, läs koden, kör `check.js` först
- **Enklast tillförlitliga lösning** — förklarlig determinism framför smarta abstraktioner
- **Verifierat, inte antaget** — skilj det du testat från det du tror
- **Säkerhet är lagrad** — klientvalidering är UX, serverns RLS är den verkliga gränsen
- **Osäkerhet är ärlighet** — gammal data ska se gammal ut, saknad data ska sägas, hitta aldrig på
- **Bevis framför intuition** — observera, formulera hypotes, gör minsta ändring, inspektera

Fullständig metodik: **`/first-principles-engineering`**.

Anpassa djupet till risken: en CSS-justering behöver ingen revision. En ändring i
aggregeringen eller säkerheten gör det.

## Regler för avgränsad implementation

- **Ändra inte väntetidsmodellen** (blocket från `PACE_RATE` till `getStatusLabel`) utan att det är
  uppgiften. Den är appens kärna.
- **Bygg inte om fungerande delar** för att en annan arkitektur vore finare.
- **Dela inte upp `src/main.js`** utan att fråga.
- **Rör inte `VENUES`** om uppgiften inte uttryckligen handlar om venue-data.
- **En ändring i taget**, aldrig parallella redigeringar i samma fil. `src/main.js` har trunkerats
  två gånger av parallella AI-redigeringar. Ange radantal före och efter.
- **Lägg till nya `onclick`-funktioner i `Object.assign(window, …)`** — annars går de sönder tyst.
- **Skriv aldrig om en hel fil.** Kirurgiska ändringar.
- **Läs filen efter varje mönsterbaserad ändring** (`sed`, `perl`, `awk`, sök-och-ersätt). Ett
  mönster som matchar fel ändrar inte en rad utan alla, och det syns inte i utdata. En
  `perl`-ersättning avsedd för en rad i `CLAUDE.md` sprutade in sig före alla 256 raderna och
  tredubblade filen — `npm run verify` var grönt hela tiden, för ett testsvit verifierar inte en
  Markdown-fil. Föredra exakta redigeringar framför regex när träffarna är få.
- **Verifiera det du faktiskt ändrade**, inte bara att något annat fortfarande fungerar. Gröna
  tester är inget bevis för att den redigerade filen är hel.
- Skilj alltid **befintliga problem** från problem din ändring orsakade.

## Säkerhet

**Committa aldrig `.env`** — ligger i `.gitignore`. Den har `VITE_MAPBOX_TOKEN`, Mapbox-token "Qbar app" (obegränsad,
för iOS-appen och `npm run dev`; mall i `.env.example`). Vercel bygger webben med "Qbar webb" (begränsad till
qbar-app.vercel.app och anchor-queuebar.vercel.app, satt i Vercel-projektet), Xcode Cloud med "Qbar app" som hemlig
miljövariabel. Supabase-URL och anon-nyckel ligger i klartext i `src/main.js`. Det är avsiktligt: RLS och funktionerna i
`supabase/migrations/` bestämmer vad anon-nyckeln når (granskat i produktionen 2026-11-11). `user_id` i `reports` är
**hemligt**: anon läser bara `REPORT_COLUMNS` och bara aktiva rader (45 min), andra ser `reporter` (sha256 av id:t), och
id:t är nyckeln till `delete_my_data` och `my_reports`. Äldre rader nås bara via `report_history()` (utan `reporter`/`net`)
(`20261124000000_reports_active_only.sql`). Läs aldrig `user_id` i klienten och lägg aldrig tillbaka `select('*')`. Se
[docs/DATA_MODEL.md](docs/DATA_MODEL.md) avsnitt 8.

All text från databasen **måste** gå genom `escapeHtml()` innan den hamnar i en HTML-sträng.
`venue_id` skrivs oescapat i `onclick` och är säkert **bara** tack vare filtret i `loadReports`
som släpper igenom enbart kända venue_id — ta inte bort det filtret.

## Commit-konvention

```
Kort imperativ titel

Brödtext som förklarar vad och varför (inte hur).

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01MPy84B9aXUBmuBJs5cHVmD
```

Kör `node scripts/check.js` före varje commit. Alla kontroller måste passera.

## Mönster från tidigare sessioner

- `animation-fill-mode: forwards` krävs för keyframes som sätter ett sluttillstånd
- `@keyframes rowInEmpty` kodar `opacity: 0.55` i `to` — sätt aldrig opacity direkt på `.erow--empty`
- Tomma kort **måste** sorteras sist — använd alltid `localeCompare(b.name, 'sv')`
- Köstatus heter **`'none'`** i modellen (`waitToStatus`, `computeStatus`), aldrig `'free'` — `free` är bara CSS-klassen
  (`getStatusClass`). Jämför aldrig `computeStatus(...)` med `'free'`: "Bäst nu" valde aldrig ett ställe utan kö av
  just det skälet (låst fast av `tests/bestnow.test.js`)
- Utforska utan sökning: färska först, **kortast kö överst** (`QUEUE_RANK`), sedan nyast rapport. Chippet "Kort" är
  bara `short`; medel syns under "Alla". Trenden (kortets ändringsrad och listans pil) är **en** regel, `queueChange`:
  senaste mätningen mot den senaste som är ≥10 min äldre, i olika intervall
- **"Ingen kö" (`'none'`) betyder att ingen står framför** — aldrig "det går fort". 1–9 personer vid en snabb dörr är
  `short` och "<5 min". Låst fast av `tests/wait.test.js` och `tests/status.test.js`
- **Stängt** (`isClosed`: från kvällens stängningstid till lunch, från lunch till kvällens kända öppning, och hela
  kvällen en dag stället inte öppnar): ingen
  väntetid (`venueWaitText` ''), status `unknown`, ingen pill, sist i listan med "Stängt", kortet utan knappar, kan inte
  rapporteras. Stänger stället innan du hinner fram säger kortet det i stället för att visa en prognos. `closing` är en
  tid för alla dagar, eller sju värden måndag–söndag (ur OSM:s `opening_hours`, och 38 ifyllda för hand 2026-11-16 ur
  ställenas egna sidor eller Thatsup) där `false` = stängt den kvällen; natten hör till dagen den började
  (`closingTonight`, lördag 02:00 = fredag). Testläget är en fredag.
  `null` = okänd tid: aldrig "Stängt", ingen stängningsrad (14 synliga ställen helt utan tid). Fyll i när en riktig tid är känd, gissa aldrig
  `opening` (direkt efter `closing`, samma form, 2026-11-30) är kvällens öppning ur samma OSM-sträng, eller ur ställets
  egen sida/Thatsup/nightli (källa per ställe i `data/opening_hours_sources.json`): passet som slutar på just den dagens
  `closing` (kvällen, inte lunchen), `false` exakt där `closing` är `false`, annars `null` (okänd). `isClosed` använder
  den: före öppningen (`opensLater`) är stället stängt och kortet säger "Öppnar 17:00 · stänger 03:00" på en rad
  (`closedText` + `nextOpeningText`). Öppnar det före lunch (Cadierbaren 07:00) är det öppet från öppningen och i
  dagens kväll, inte gårdagens natt (`morningOpen`, `venueNight`). Öppning före 06:00 räknas som efter midnatt (Neu
  '00:00' = stängt kl 23). Testläget (och rundturen) räknar inte öppningen. `null` = okänd: som förut, och
  `clubDaytime` (klubb stängd 06–20) gäller bara klubbar utan känd öppning. Gissa aldrig här heller
- **Stängt för gott** → raden raderas ur `VENUES`. **Stängt för säsong, ombyggnad eller oklart** → id + skäl i
  `HIDDEN_VENUES` (direkt efter `VENUES`); raden tas bort ur arrayen vid start, så stället finns inte i karta, lista, sök
  eller rapport. Öppnar det igen: ta bort raden i `HIDDEN_VENUES`. Testdatan får inte använda ett dolt ställe (`check.js`)
- **Ingen data äldre än 45 min** någonstans — inte heller `computeStatus` reservväg för rapporter utan antal
- Färskhetsraden ersatte den gamla "Stockholm just nu"-widgeten med räknare per status. Antalen
  finns redan i filterchipsen, så raden visar bara det chipsen inte säger — hur färsk datan är.
  Lägg inte tillbaka räknarna; det är redundans (princip 5)
- `venueFreshStatus()` använder 45 min som färskhetsgräns, samma som `estimateWait`
- `computeExploreSummary()` returnerar `{fresh, lastTs, total}`; `exsumText()` formaterar
- `renderExploreSummary()` sätter om sitt 30-sekundersintervall vid varje rendering, så raden
  åldras även utan ny data
- Pulsanimation: ta bort klassen → tvinga reflow (`void el.offsetWidth`) → lägg tillbaka
- Väntetid är aldrig en fast sträng per status — alltid `venueWaitText()`
- **Två kartkällor, inga kluster:** `venues` = ställen med en pill (färsk väntetid); `venues-empty` = ställen utan data,
  små ljusa prickar med mörk kant (`venues-empty-dots`) under zoom 14 och tomma ringar med ljus kant därifrån — neutralt
  vitt, för färg betyder status och grått försvann i gatorna. `updateMapStatuses` fördelar dem.
  Siffror i bubblor ("21") är borta: de såg ut som data men sa bara "här vet vi inget". Krockande pillar löser
  `declutterPills`: valt ställe → "Bäst nu" → längst kö (Fullt före intervall, färskt före 15–45 min) syns och får "+N"
  (`venues-more`, tryck zoomar in); övriga döljs (`hidden`) tills de får plats. Körs efter data, val och `moveend`, men
  skriver källan bara när datan eller döljda/"+N" ändrats: varje `setData` lade ut alla pillar på nytt och de ryckte till.
  Glöden är liten (22–64 px, 0,3) — den stora gjorde kartan suddig. Den enda vägen till en väntetid är `venueWaitText()`
- **Ikoner utzoomat, siffror inzoomat:** under zoom 13,25 visar ställen med data bara en rund ikon i statusfärgen
  (`venues-icons`, bilderna `pin-bar-*`/`pin-club-*`), med blå ring runt "Bäst nu" (`venues-icon-focus`). Mellan
  `PILL_MIN` (13,25) och `PILL_FULL` (13,75) tonar ikonerna ut och pillarna med väntetiden in; uttrycken `pillsIn`/
  `iconsOut` räknas av Mapbox på grafikkortet, ingen JavaScript per bildruta. Över hela stan visar färgen var kvällen
  händer, på ett område jämför man siffrorna. Utzoomat räknar `declutterPills` om bara när data eller val ändras (och
  som vid `PILL_MIN`), i stället för att skriva om källan vid varje kartrörelse. Kapseln växer ur ikonen utzoomat
- **Barer/Klubbar är ett val för hela appen** (`_venueType`, `setVenueType`, `venueTypeMatches`): knapparna under kartans
  sökfält och listans Barer/Klubbar är samma val. Det gäller kartan, listan, filterräknarna, färskhetsraden och "Bäst nu";
  Live-flödet och sökningen filtreras inte. Ett tryck på den valda typen igen tar bort valet
- **Öppet nu** (`_openNow`, `toggleOpenNow`, `venueShown`): en växlingsknapp på kartan (efter Klubbar) och i listan med
  samma läge; döljer `isClosed`-ställen **och ställen utan känd tid** (`minutesToClose` null: vi vet inte att de är öppna)
  i kartans nålar/pillar (samma filter i `updateMapStatuses` som typen), listan och filterräknarna. Tömmer filtren listan
  säger den vilket filter det var och har "Rensa filter" (`clearListFilters`). **Mina ställen** (`_favOnly`) och **Närmast** (`_sortNear`) finns bara i listan, först i filterraden
  före avskiljaren; alla tre kombineras med status och typ (`listShown`, `syncToggles`). Närmast sorterar på avstånd
  (stängda sist, inga sektioner, ingen "Bäst nu" överst); utan position startar trycket platsen och knappen säger
  "Letar efter dig…" tills första positionen (`_nearPending`, `onPosition`). Rundturen slår av Öppet nu och Mina ställen
- **Områden** (`flyToArea`): knappar efter Alla · Barer · Klubbar i samma rad (rullar i sidled), en per område med
  ≥10 ställen, störst först (`renderAreaChips`, räknas ur `VENUES`). Kartans sök visar också områden från 3 tecken
  (`areaHits`: "söder" → Södermalm · Område · 106 ställen). **Platser** som inte är stadsdelar (`PLACES`: Stureplan,
  Hornstull) räknas som områden i sökningen: ställena inom radien hittas av "stureplan" (`placeOf`). Båda **flyttar
  bara kartan** (`mapViewPadding`, samma ram som startvyn) och filtrerar inget, så en kortare kö i grannområdet syns
  fortfarande. Inget kort öppnas
  Valt område (`_selectedArea`, `selectArea`) är vitt som typknapparna och gäller samtidigt med Alla/Barer/Klubbar:
  byts typen ramas samma område in för den nya typen. Ett nytt tryck på området tar bort valet
- Grundkartan är **Mapbox Standard**: riktiga 3D-byggnader, landmärken (Slottet, kyrkorna, Berns) och ljus, men **inga
  3D-träd** (`show3dTrees: false` i Natt och Ljus): träden var två tredjedelar av ritanropen och fick panoreringen att hacka.
  **Inga skuggor och ingen terräng**: rotstilen har egna `lights` (`MAP_LIGHTS`, Standards värden per läge med
  `cast-shadows: false`, satta med `setLights` före importbytet i `setMapStyle`) och `terrain: null`; roten slås ihop sist
  och vinner över grundkartan. Ändrar Mapbox Standard sitt ljus följer det inte med. **Karttyp**
  väljs i lagermenyn (rund knapp under profilknappen, `toggleMapStyleMenu`/`setMapStyle`): **Natt** (standard),
  **Ljus** eller **Satellit**. Lägena står i `MAP_STYLES`; ett nytt läge är en rad där och en förhandsbild i
  `public/map-styles/<id>.jpg` (144 px, beskuren skärmbild). Valet sparas i `qb_map_style` (gamla `qb_map_light` läses
  som reserv; sparad `'dusk'` från det borttagna läget Skymning blir Ljus).
  Grundkartan är en import med id `basemap` i en tom stil. Annan stil (satellit ↔ standard) byts med
  `removeImport` + `addImport` med lägets egen config; `updateImport` bytte bara adressen och behöll förra lägets config
  (satelliten fick nattljus och vägar). Importen ritas under våra lager, så nålar och pillar ligger kvar. Samma stil
  byter bara configen (`setConfig`). **Satellit** har dagsljus (nattljuset lade ett grått filter över flygbilderna),
  inga ritade vägar eller gränser (`config` i `MAP_STYLES`) och zoom till 18 (`maxZoom`; övriga 17). Satellitbilderna
  hämtas först när någon väljer Satellit. Affärer och hållplatser är avstängda i importens config.
  Våra egna lager får `*-emissive-strength: 1` i kartans load, så att nattljuset inte dämpar statusfärgerna. Ett valt
  ställe flyger till zoom 15 med lutning 45°, där 3D-byggnaderna syns
- **Ljus** ersatte Skymning (som var för likt Natt): Standard i dagsljus med vita hus (`colorBuildings`) mot grå mark
  (`colorLand`), så att 3D-modellen syns och statusen är den enda färgen. `focus3d`: ett valt ställe flyger till zoom
  16,2, lutning 60° och vrids 30° till (`_vcBearing` minns riktningen före), och ställets hus färgas i statusfärgen
  (`lightVenueBuilding`: featureset `buildings`, tillståndet `select`, `colorBuildingSelect`). Okänd status färgar inget.
  Huset tas bort och riktningen går tillbaka i `vcHideNow` (lutningen till högst 28°, annars ritades 45–60° resten av
  kvällen) och vid byte av karttyp. Den valda knappen (`.fbtn.active`) och testlägets etikett har en mörk kant, annars
  försvann de mot den vita kartan
- **Kartan vrids som i Google Maps**: två fingrar (`touchZoomRotate`), på datorn höger musknapp eller Ctrl + dra
  (`dragRotate`); lutning bara med två fingrar uppåt/nedåt (`pitchWithRotate: false`). Ett valt ställe behåller din
  riktning. Kompassen (`#compass-btn` under positionsknappen, `updateCompass` på `rotate`, `resetNorth`) syns bara när
  kartan är vriden; nålen pekar mot norr och ett tryck vrider tillbaka. Den skriver bara `transform` per bildruta
- **Varje symbollager på källan `venues` måste bero på feature-state (`APPEAR`)**, även när värdet är fast (t.ex.
  `['*', APPEAR, 0]`). Annars kraschar Mapbox 3.33 i `updateBuckets` när kartans ljus räknas om ("reading 'paint'":
  inga state-beroende lager i en bucket som har feature-state). Hände i hälften av gångerna en kapsel öppnades
- **Animera aldrig med `setPaintProperty` på ett datadrivet uttryck** (feature-state, `['get', …]`): Mapbox laddar då
  om hela källan i workern. Ringen på `venues-urgent` gjorde det i varje bildruta (~1000 worker-meddelanden/s) och
  kartan hackade vid zoom och panorering. Kortlivade animationer går via `setFeatureState` (`appear`)
- **Kartan ska vila när inget rör sig.** Varje ändring (även `setFeatureState`) ritar om hela 3D-kartan. Därför står
  ringen runt lång kö (`venues-urgent`, opacitet 0,55) still, och pillar som väntar på introt skrivs inte om
  (`stepMapMotion`). Ringen runt lång kö andades förut (feature-state i varje bildruta): inzoomat med en lång kö ritades
  kartan om 60 gånger i sekunden utan att någon rörde den (180 mot ~10 omritningar på 3 s). Förut ritade kartan också om
  60 gånger i sekunden så fort GPS fanns. Din position är därför en `mapboxgl.Marker` (DOM, `.me-marker`), inte ett
  lager: den glider mellan positionerna (`updateMeOnMap`, 200–1000 ms) utan att kartan ritas om.
  Kartan ritas med högst 2× (en iPhone har 3×): `window.devicePixelRatio` sätts till högst 2 precis innan kartan skapas.
  Mapbox 3.33 läser bara den; Map-alternativet `pixelRatio` fanns inte, och kartan ritades i 3× (1179 × 1977 px på en
  iPhone 15) trots att koden sa annat. Med taket: 786 × 1318 px, ~30 % kortare bildruta vid panorering (mjukvarurenderat)
- **Introts glas ritas på huvudtråden** (`stroke-dashoffset`); resten av introt är transform/opacity. Kartan skapas därför
  först när glaset är ritat (`afterDraw`), och pill-bilderna ritas med `willReadFrequently` (ingen läsning från
  grafikkortet). Förut startade kartan mitt i introts ritning och den hackade i 80–130 ms åt gången
- **Listan och Live ritas bara när de syns** (`renderExploreVenues` och `renderLiveFeed` returnerar direkt utanför
  sin skärm; `showScreen` ritar dem. Live uppdaterar ändå pricken i menyn). Sorteringens nycklar räknas en gång per
  ställe, och modellens filter kollar `venue_id` före datumet (`estimateWait`, `measureQueueRates`): en omritning vid
  1000 rapporter gick från ~150 till ~17 ms. Raderna (`.erow`) har `content-visibility: auto`: de utanför skärmen läggs
  inte ut när Lista öppnas
- **Kartbiblioteket är en egen fil** (`import('mapbox-gl')` i `_mapboxLoad`, huvudfilen 364 kB i stället för 2,3 MB).
  Datan och listan väntar inte på det: på 4G syns datan efter ~0,8 s i stället för ~2,8 s. `mapboxgl` är `null` tills
  biblioteket är laddat, men bara kartkod som körs efter `map` finns använder det
- Inga `backdrop-filter` över kartan: oskärpan räknas om i varje bildruta kartan ritar
- **Tryck ska svara direkt.** `touch-action: manipulation` på allt (ingen dubbeltrycks-zoom som håller inne klicket).
  Inga icke-passiva `touchstart`/`wheel` på dokumentet utanför rundturen: `tourGuard` kopplas in i `startTour` och ur
  i `endTour` (`tourGuardOn`); förut väntade varje tryck och rullning i hela appen på huvudtråden. En tom passiv
  `touchstart` finns kvar, för utan den visar iOS inte `:active`. Allt som går att trycka på har tryckkänsla i den
  gemensamma regeln i `style.css` (skala 0,96, eller bakgrund för rader i full bredd); en ny knapp läggs till där
- **Ingen `black-translucent` statusrad.** Med den lägger iOS 26+ hemskärmsappens webbvy vid skärmens överkant men
  gör den statusradens höjd (59 pt) för kort: ett svart fält över menyn och kartan nertill. Fältet ligger utanför
  webbvyn, så ingen CSS eller JS kan nå det (det försökte `--vp-gap`, som bara förlängde sidan ut i det osynliga;
  WebKit bug 313800, Apple: läget är föråldrat). Utan nyckeln börjar sidan under statusraden, som får `theme-color`.
  `check.js` stoppar att den läggs tillbaka. `#app` är `height: 100%` av `body`, inte `100dvh`
- **Menyn flyter** (`#bottom-nav`): en kapsel 12 px från kanterna och `--nav-bottom` från nederkanten (22 px över
  hemindikatorn på iPhone, 12 px annars), 64 px hög; kartan och listorna syns runt och under den. Allt som ska ligga
  ovanför menyn (Bäst nu, Mapbox-loggan, toasten, testetiketten, listornas sista rad) räknas från `var(--nav-bottom)`
- Kartans lager uppifrån: pillar (`venues-pins`) och "+N" → tomma ringar/prickar → namn (från zoom 13,8 för pillar, 14
  för ringar, döljs vid krock — aldrig pillen) → statusglöd (`venues-glow`, under baskartans etiketter, bara färsk data).
  Du-är-här (`.me-marker`, iOS platsblå `#0A84FF` med vit kant, appens enda blå) är en Marker ovanpå alla lager, utan
  klick (`pointer-events: none`). En klicklyssnare för hela kartan (`venueAtTap`): `features[0]` är den översta; missar
  trycket allt tas närmaste ställe inom 12 px (prickarna utzoomat är 4–7 px), annars stängs kapseln.
  Startvyn ramar in ställena med färsk data (annars alla) mellan sökfältet och "Bäst nu"-kortet (`startCamera`)
- Kartans fokus (`applyMapFocus`) är enda stället som sätter pillarnas opacitet och sorteringsordning: vit ring med mörk kontur
  (`venues-focus`) runt "Bäst nu" och runt valt ställe när venue-kortet är öppet. "Bäst nu" har alltid data, så det
  döljs aldrig av en annan pill. Valt ställe ritas överst med sitt namn (`venues-name-focus`, eller
  `venues-empty-name-focus` för ett ställe utan data) och övriga tonas till
  0,3. Data 15–45 min gammal (`aging`) är blekare (0,6), samma gräns som `.erow--stale` i listan
- Ett filter som aldrig ska matcha skrivs `['has', '__ingen__']`. `['==', 1, 0]` tolkas som gammalt filterformat och
  ger ett Mapbox-fel; under kartans start (innan `load`) stänger det av kartan
- Venue-kortet är inget ark. **På kartan** (`vc--map`) är det en kapsel i pillens form och statusfärg som växer ur pillen
  (`vcMorph`) och sitter kvar på stället när kartan rör sig (`vcPlace` på `move`): namn, väntetid, huvudknappen.
  `vcPlace` flyttar med CSS-egenskapen `translate`, inte `left`/`top` som gav en ny layout i varje bildruta (`vcMorph`
  animerar `transform`, så de krockar inte). Kartans markering (`applyMapFocus`) och `flyTo` väntar tills kapselns
  animation har börjat (`grow.ready`); omplaceringen av pillarna fick annars kapseln att hacka i starten. Flygningen
  tar 500 ms (var 800): varje bildruta under den ritar hela 3D-kartan, så den ska vara kort. Ett
  tryck på kapseln fäller ut resten (`vc--open`), ett tryck på kartan stänger och kapseln krymper in i pillen. **I Lista
  och Live** (`vc--inline`) läggs samma element direkt efter raden (`row.after`), raden får `is-open`/`aria-expanded`,
  och ett tryck till fäller ihop den. Ingen mörk bakgrund, inget handtag, inget kryss. Den utfällda kapseln har
  "Stäng" som text längst till höger i länkraden (`.vc-link--close`), för den är stor nog att se ut som ett kort;
  annars Escape och en dold `#vc-close` för tangentbord. Skärmbyte stänger direkt (`vcHideNow`). Ett rektangulärt ark
  nertill kändes genererat och dolde det man tryckt på
- Listorna ritas om med `innerHTML`; `vcPark` flyttar ett utfällt kort undan och lägger tillbaka det under samma
  ställes nya rad (eller stänger, om raden är bortfiltrerad). Kapselns `left`/`top` nollas vid stängning, annars
  följde de med in i listan. Den utfällda raden rullas fram ovanför menyn (`vcRevealInline`)
- Innehållet i viktighetsordning: väntetiden, vad den bygger på (`#vc-sub`: "25–50 personer i kö · 2 rapporter
  senaste 20 min", siffran är medianen), `#vc-meta` (kvällens tider eller "Öppettider okända", "N på väg", "N kom inte in
  senaste 45 min" ur `refused` per nät), adress · område · typ · avstånd (`#vc-area`), prognosrutan (`#vc-go`),
  Rapportera · Vägbeskrivning · Dela · ☆, rapporterna hopfällda och "Fel uppgift? Anmäl" (mailto) **alltid**, även stängt
  och utan rapporter: fel öppettider går inte att rätta på annat sätt. Ett öppet kort är ett steg i historiken
  (`history.state.card`): bakåt stänger kortet, Stäng tar bort steget (`_vcBackSkip`), ett skärmbyte ersätter det.
  Animationerna är bara `transform`/`opacity`/`height`; kartans `flyTo` startar vid `animation.ready`
- Huvudknappen följer läget (`renderVenueCard`): vid stället (`isAtVenue`: ≤150 m med GPS-osäkerheten, högst 100 m, till
  din fördel) → "Rapportera kön"; annars "Jag ska dit · 12 min" (`vcGoThere`: vägbeskrivning + "på väg"); över 40 min promenad
  eller om stället stänger innan du är framme → bara "Vägbeskrivning · 7,8 km"
- Vägbeskrivning (`openDirections`) öppnar Google Maps till fots med "namn, adress, Stockholm" som mål, på alla enheter.
  Länken `#vc-dir` i länkraden visas bara när huvudknappen inte redan öppnar vägbeskrivningen: vid stället ("Rapportera
  kön") och på stängda ställen. Bredvid "Jag ska dit" eller "Vägbeskrivning · 7,8 km" vore den samma knapp två gånger
- `renderVenueCard` ritar innehållet, `openVenueCard` öppnar. Ett öppet kort ritas om vid ny data och ny position
  (`refreshVenueCard`). All omritning efter läsning, fel och väckning går genom `renderReports()`
- Positionen följer med (`watchPosition`, omritning efter ≥25 m), men frågan om plats kommer först när den behövs:
  positionsknappen under karttypsknappen (`locateMe`, flyger till dig) eller Rapportera (`startLocation`). Har du redan
  sagt ja startar den vid start (Permissions API). Nekad plats ger en toast vid trycket. `loadReports` har löpnummer
  (ett äldre svar skriver aldrig över ett nyare) och 15 s tidsgräns; `visibilitychange` ritar om direkt när telefonen
  väcks
- "Bäst nu" rangordnar efter **tid tills du är inne**: promenad + kö (+5 min om datan är 15–30 min). Andra på väg
  (`othersOnWay`, från 3) räknas som halva antalet extra framför, som i `forecastWait`, så att alla inte skickas till
  samma ställe. Över 40 min promenad räknas inte, och stället måste ha ≥45 min kvar när du är framme
- Avstånd och gångtid: `distanceKmTo` / `walkMinutesTo` (5 km/h fågelvägen) / `formatDistance` — samma siffror i
  kortet, "Bäst nu" och "På väg"
- **Telefonens klocka** (`_clockOffset`, `SUPABASE_OPTIONS.global.fetch`): varje Supabase-svar ger serverns tid
  (`Date`-huvudet). `loadReports` flyttar `created_at`/`expires_at` till telefonens klocka när skillnaden är ≥30 s, så att
  all ålder (räknad mot `Date.now()`) stämmer. Förut räknades en färsk rapport inte alls på en telefon som gick efter
- Startvyn (`startCamera`) ramar in ställena med färsk data och håller zoomen ≥12,4
- Kartans rörelse (`trackMapChanges` + `stepMapMotion`, driven av kartans rAF-slinga): pillarna tonar fram längst kö
  först, 20 ms isär (var 70: sista av ~20 pillar kom ~2 s efter introt), när introt är borta (`afterSplash`, eventet
  `qb:splashdone` från `index.html`); en pill som byter värde tonar in
  på nytt; en ny kö-rapport skickar ut en våg (`venues-ripple`). Opacitet via feature-state `appear` (källan har
  `promoteId: 'id'`), multiplicerad in i `applyMapFocus`. Kartans inzoomning väntar också på introt och tar
  600 ms (var 2,2 s: kartan stod still först ~5 s efter start på 4G). Inget av det vid
  `prefers-reduced-motion`
- Bara `report_type: 'initial'` mäter kölängd (`isQueueReport`); `followup` är positioner i kön
- "Fullt" kräver ≥2 mätta sessioner — härled det aldrig ur `venue.pace`
- Kö-session i localStorage `qb_queue_session`; uppföljningar behöver ≥4 min mellanrum (server: 3). "Ingen kö" startar
  ingen session — det finns ingen kö att stå i. En rapport vid stället avslutar "På väg"; en rapport långt ifrån
  (`isFarFrom`, >300 m) tas emot men startar ingen session. Står du redan i kö på samma ställe blir en ny rapport en
  uppföljning. "Jag är inne" >20 min efter senaste punkten frågar "Kom du in nyss?" — "Tidigare" skickar inget.
  Krysset frågar "Varför lämnar du kön?": **"Kom inte in"** (`refused`, 0 framför: nådde dörren, mäter takten och
  kalibreringen som "inne"; sent tryck skickas utan antal) eller **"Gav upp"** (`left`, utan antal, ingen mätpunkt).
  Båda avslutar sessionen på servern. Förut skickade krysset inget, och appen lärde sig bara av dem som kom in.
  **Påminnelse** (`scheduleQueueReminder`, bara iOS-appen via `@capacitor/local-notifications`): 5 min efter senaste
  punkten "Hur många är framför dig nu?", en per punkt, borttagen när kön avslutas; tryck öppnar uppdateringen
- **Utan täckning** (`holdReport`, `sendPendingReport`): en rapport som inte når fram (nätfel, inte serverns nej) sparas i
  `qb_pending_report` och skickas vid `online`, väckning och pollning, **bara inom 3 min**: servern sätter tiden när den
  kommer fram, så en äldre mätning skulle se färsk ut. Uppföljningar sparas inte
- **Spärr för gamla iOS-byggen** (`checkMinBuild`, från bygge 13): vid start och väckning jämförs `App.getInfo().build`
  med `min_ios_build()` (`app_secrets`); äldre bygge får helskärmen `#update-gate` med länk till TestFlight. Inget svar
  släpper fram appen. Höj värdet efter varje nytt bygge (store/APP_STORE.md, "Bygga och ladda upp" steg 5)
- Testläget skickar aldrig något (rapporter, sessioner, "på väg") och syns med en etikett längst ned. Stängning räknas
  mot 23:00 i testläge (`_testNightMin`): testdatan är en kväll, och klockan 10 var annars varje testställe stängt
- "På väg" i localStorage `qb_on_my_way`; efter ankomst frågar bannern om rapport i 30 min
- **Köfrågan och kömätningen** (bara iOS-appen, av som standard, Profil → Köfrågor, `toggleQueueDetect`): hela systemet,
  regler och kontrakt står i **`docs/KOMATNING.md`** — läs den först. Kort: `ios/App/App/QueueDetect.swift` (plugin
  `QueueDetect`; reglerna rena i `QueueDetectRules.swift`, kontrolleras med `bash scripts/check-ios-rules.sh`) frågar
  när man kommit gående och står still vid en dörr (`src/venue-geo.json`, `node scripts/fetch-osm-geo.mjs`) i 5 min
  fre–lör 21–03 och mäter kön live (`dwell_start`/`dwell_answer`/`dwell_cancel`/`dwell_end`, utkorg `qd_outbox`).
  Appen visar `queue_live()` (från 3 nät) när rapporterna inte ger minuter (`venueWaitText`, `measuredWaitText`).
  Notisknapparna tolkas av `queueNoticeAction`, länkarna `/ko/`, `/inne/`, `qbar://` av `parseQueueLink`. Köklockan
  på låsskärmen: `LiveQueue` + `ios/App/QbarWidgets/`. Ändras reglerna: ändra `public/integritet.html` och
  `store/APP_STORE.md` också
- **Dörräknaren och kalibreringen** (`20261215010000_door_and_calibration.sql`): krogens takt vägs in med vikt 3 men
  kläms till 0,5–2× takten utan dörr (stället får inte kunna styra sin egen kö), `door_tick` högst 1 per 1,5 s.
  Kalibreringen multiplicerar minuterna per ställe. Samma i `estimateWait` och `qbar_estimate` (`tests/krog.test.js`)
- Senaste sökningar i localStorage `qb_recent_searches` (högst 5, `saveRecent`/`recentHtml`/`pickRecent`): visas som
  "Senaste" i kartans, listans och Rapporteras sökfält när fältet är tomt och har fokus. Aldrig under rundturen
- "På väg"-antal kommer från RPC `on_my_way_counts()` (≥3, serverside; `supabase/migrations/20261111040000_on_my_way.sql`,
  saknades i produktionen före 2026-11-11). Klienten döljer också <3
- Favoriter finns i `qb_favorites` på enheten. Tabellerna `favorites`, `user_profiles` och `report_votes` är tömda och
  stängda (de var öppna för alla)
- **Notiser om favoriter** (`togglePushNotifications`, profilen och rutan efter en ny favorit): Edge Function
  `supabase/functions/notify-favorites` körs av en databas-webhook vid varje ny rapport och skickar till alla med stället
  i `push_subscriptions.venue_ids`. Uppföljningar och den egna rapporten ger ingen notis; samma ställe ersätter förra
  notisen (`tag`). Texten och statusen kommer ur samma uppskattning som appen visar (`qbar_notify_estimate`,
  `20261203000000_notify_estimate.sql`), aldrig ur rapportens `queue_status`: obekräftat (färre än 3 nät överens) ger
  bara appens antal ("10–24 i kö", "Oklart läge"), aldrig minuter eller status. **Surrar bara när statusen bytts**
  mot uppskattningen före rapporten (`renotify`, annars tyst ersättning). Texten byggs i `notify.js` (låst av
  `tests/notify.test.js` mot `AHEAD_BUCKETS`). Titeln och takten tas ur
  `venue-names.js` (genererad ur `VENUES`: `node scripts/venue-names.mjs`, testet larmar vid skillnad), aldrig ur
  rapportens `venue_name`, som är fri text från klienten. Prenumerationer tas bara emot till webbläsarnas push-tjänster.
  Tryck öppnar stället i Lista (`?venue=`, `openVenueFromNotification`). iPhone kräver hemskärmsappen. Servern
  sätts upp enligt `supabase/README.md`; nycklarna finns inte i repot (`PUSH_PUBLIC_KEY` i main.js är den publika)
- **"Säg till när kön är kort"** (klockan `#vc-short` bredvid stjärnan, `vcToggleShortAlert`, `qb_short_alerts`): en
  notis bara när den **bekräftade** uppskattningen BLIR kort eller ingen kö (none/short efter något annat; `shortAlertFor` i `notify.js`), inte
  vid varje rapport. Listan går till servern med favoriterna (`push_subscriptions.short_venue_ids`,
  `save_push_subscription(..., p_short_venue_ids)`, `20261130000000_short_alerts.sql`); har man stället som favorit
  också får man vanliga notisen. Notiserna av: klockan slår på dem med samma flöde som Profil. Dold i appskalet
  (`IS_NATIVE_APP`) tills APNs finns
- **Publiken** (`crowdText`, `loadCrowd`, `sendCrowd`, `setGender`; `supabase/migrations/20261209000000_crowd.sql`): kön
  väljs frivilligt i Profil (`qb_gender`, förvalt "Vill inte säga" = inget skickas). Efter ett lyckat "Jag är inne"
  skickar `recordEntered` `crowd_add`; servern räknar bara ett eget "inne" efter en kömätning vid stället (`near_venue`
  true, ≥2 min i kön, "inne" ≤5 min), en gång per telefon och ställe och timme, utan id (`crowd_entries`, raderas efter
  en timme). Kortet (`#vc-crowd`, bara öppet): "Publik: 55% män / 45% kvinnor" + "Baserat på 22 frivilliga rapporter
  senaste timmen", bara från 10 rapporter (`crowd_mix`); icke-binära räknas först från 5. Aldrig i lista, karta,
  filter, "Bäst nu", notiser eller `venue_stats()`. Låst av "publiken" i `tests/hardening.test.js`. Testdatan: Spy Bar
  och Berns. **Frågan efter rundturen** (`askGender`, `#gender-modal`: kort mitt på skärmen, mörk bakgrund utan oskärpa,
  fyra lika stora svar): "Klart" i rundturens sista steg frågar en gång (`qb_gender_asked`), aldrig efter "Hoppa
  över"/Escape eller om kön redan valts i Profil; Escape i frågan = "Vill inte säga"
- **Qbar för krogar** (`krog.html`, `src/krog.js`, `src/krog.css`; egen ingång i `vite.config.js`): ställen med avtal
  loggar in med e-postlänk (Supabase Auth, `shouldCreateUser: false`; konto + rad i `venue_accounts` läggs upp för hand,
  `supabase/README.md`). Statistiken räknas i `venue_stats()` och kommer bara sammanställd för inloggat ställe. Modellen
  finns därför **två gånger**: `estimateWait` m.fl. här och `qbar_*` i `supabase/migrations/20261118000000_krog.sql`.
  Ändras modellen: ändra SQL:en i en ny migrering, `tests/krog.test.js` (PGlite) larmar när de glider isär. "Din rad i
  Qbar" (`venue_notes`) visas i kapseln som "Från stället ✓" (`#vc-from`, `loadVenueNotes`, bara kvällens rad efter
  06:00, `escapeHtml`) och läses aldrig av modellen. Ett inloggat ställe (`authenticated`) når inte `reports` alls
  (`20261118010000_krog_no_direct_reports.sql`); appen kör alltid som anon. Kvällsgränsen räknas i telefonens tid i
  appen och krogsidan men i Europe/Stockholm i SQL: samma i Sverige, och appens `nightKey` gör likadant (medvetet).
  Raden har ingen realtid: den syns vid nästa `loadReports` (≤30 s utan realtid, annars vid nästa rapport eller ≤2 min).
  `venue_id` utanför `VENUE_NAMES` (dolt, borttaget) visas som "Syns inte i appen just nu", demon som "Demo" utan den
  raden. Kurvan och rutnätet har minuter bara där appen hade visat minuter (bekräftat och mätt dörrtakt,
  `20261206000000_krog_minutes_measured.sql`, låst av `tests/krog.test.js`). Demo: `supabase/demo-krog.sql` plus pg_cron
  `qbar-demo` (var 10:e minut en kömätning med kö-session och en uppföljning på förra, och demons rad återställs: lösenordet
  är enkelt); lösenordsinloggning bara för demokontot. Appens
  historikläsningar har `.neq('venue_id', DEMO_VENUE_ID)`: ta inte bort det, då tränger demon undan riktiga ställen
- Samtyckesrutan är ett besked med "Jag förstår", inget val — appen kan inte fungera utan ID, och "utan att spara
  data" lovade något koden aldrig gjorde. Integritet och villkor är en egen sida, `public/integritet.html` (länkad från
  samtycket och Profil). Ändras vad som sparas eller vilka tjänster som används: ändra sidan i samma commit
- **Ångra** (Profil): din senaste kömätning under 45 min, via `delete_my_report` (tar resten av kö-sessionen med).
  Ingen flaggning av andras rapporter: en flagga kostar ett nytt id att missbruka, och medianen plus en egen rapport
  från platsen rättar redan en felaktig siffra
- **Oense rapporter** (`est.conflict`): de färska ligger minst ett intervall isär → intervallet täcker lägsta och
  högsta, kortet säger "rapporterna går isär: ingen kö till 50+ personer". **Plats** (`onSite`, och likadant i
  `qbar_estimate`, `20261203010000_near_venue_sure.sql`): rapporter med position vid stället (`near_venue` true) väger
  före okänd plats (null), som väger före långt ifrån (false, >300 m). Låst av `tests/wait.test.js` och `tests/krog.test.js`
- Kartans sök är en combobox: pil upp/ned väljer träff (`_mapActive`, `aria-activedescendant`), Enter öppnar den
- `public/sw.js` cachar fortfarande ingenting, men en sidladdning utan nät får en egen sida ("Ingen internetanslutning",
  Försök igen) i stället för webbläsarens fel (krog.html får en egen mening). Rapporter äldre än 90 dagar flyttas varje
  natt till `reports_archive` utan `user_id`/`reporter` och raderas (pg_cron `qbar-gallring`); historiken och krogsidans
  rutnät läser 8 veckor, så gränsen får aldrig under 8 veckor. Långtidsdata för krogarna: `reports` + `reports_archive`.
  Ändras gränsen: ändra `public/integritet.html` också
- `forecastWait()` visas bara med ≥3 initial-rapporter från ≥2 personer på 30 min över ≥10 min. Trenden är lutningen
  över alla rapporter, med tak ±0,5 personer/min — inte första mot sista rapport
- Taktlager i `estimateWait`: ikväll → `_historicalRates` (samma veckodag ±1 h, ≥3) → `venue.pace`.
  Priorn väger som 2 sessioner, så den är **trög** — med 3 mätningar väger den fortfarande 40 %
- **Köstart** på kortet ("Brukar få kö runt 23:30 på fredagar", `queueStartFor`/`queueStartHint`, raderna från
  `loadHistoricalPatterns`): första halvtimmen kvällen (natten hör till dagen den började) med minst medellång kö i
  minst hälften av kvällarna med mätningar då och minst två, ≥3 kvällar den veckodagen, annars ingen rad. Under siffran;
  passerad och med färsk data sist i `#vc-meta`. Aldrig i listan eller när stället stängt för kvällen.
  Låst av `tests/queuestart.test.js`
- `qbCalibration()` i konsolen: medianfel, bias (+ = appen lovade för kort väntan), andel i intervall
- **Rundturen** (`startTour`, `tourGo`, `tourNote`, `tourGuard`, `endTour`, `#tour` i `#app`): en övning i appens riktiga
  gränssnitt, första gången efter "Jag förstår" (`qb_tour_done`; den som redan samtyckt ser den inte), igen från Profil
  ("Så funkar Qbar", `replayTour`). **`?tour` i adressen spelar första gången igen** (glömmer samtycket och rundturen):
  så förhandsvisas den. Stegen i `tourGo`: intro → tryck på områdesknappen Södermalm (`selectArea` anropar `tourGo`) →
  välj ett ställe på kartan eller i listan (`openVenueCard` anropar `tourVenueTapped`; ett ställe utan rapport öppnas
  men övningen väntar) → spotlight på väntetiden, sedan på `#vc-sub` (kapseln fälls ut) → spotlight på Rapportera →
  välj antal i `#rs2` (`pickAhead` skickar aldrig under övningen, `tourPicked`) → "Slutför övningen" → "Öppna kartan".
  Nästa instruktion visas när kartan och kapseln stått still (`moveend`, animationernas `finished`; `tourWhenStill`),
  aldrig efter en gissad tid. `tourGuard` (capture-fasen, bara under rundturen) släpper bara igenom tryck på stegets mål (`_tourAllow`),
  instruktionen och "Hoppa över"; Escape avslutar. Rapportera frågar inte om plats under övningen. Medan den pågår är
  `testDataEnabled()` sann: testdatan visas och varje instruktion börjar med "Exempel · steg 2 av 4" (text utan ruta;
  "Hoppa över" som grå text uppe till höger, sökfältet dolt), klockan står på 23:00 och inget skickas.
  `endTour` lägger tillbaka de riktiga rapporterna och takterna, tar bort områdesvalet och visar startvyn
  (`_prevPill = null`, så att riktiga köer inte ser ut som nya rapporter)

## Känd skuld

Dokumenterad i [docs/](docs/). De allvarligaste:

1. *(åtgärdad, se nedan)*
2. *(åtgärdad, se nedan)*
3. *(åtgärdad, se nedan)*
4. Täta kvarter (Stureplan, Gamla stan) har ställen några meter isär. Utzoomat visar Stureplan en pill med "+N"; Hell's
   Kitchen och Sturecompagniet (3 m) skiljs inte ens vid zoom 18. Ingen exakt samma koordinat (test i `tests/venues.test.js`)
5. *(åtgärdad, se nedan)*
6. *(åtgärdad, se nedan)*
7. **Ingen linter.** Medvetet uppskjutet — se motiveringen under Kommandon
8. *(åtgärdad, se nedan)*
9. *(åtgärdad, se nedan)*

**Åtgärdat:**

- `sessionRates` mätte takten 0 från en session som rapporterat "Ingen kö"
  (`aheadBucket(0).width` är 0). Två sådana sessioner fick appen att visa "Fullt" när kön började
  byggas. Löst med `&& aheadBucket(first.people_ahead).width > 0`, låst fast av fem tester i
  `tests/sessions.test.js`
- Serverfel visades som "inga rapporter". Löst med `_loadState` — se avsnittet nedan
- Modellen hade inga tester. 246 enhetstester + 22 E2E-tester finns nu
- Ingen spärr före commit och ingen CI. Båda finns nu: `.husky/pre-commit` och
  `.github/workflows/verify.yml`
- `map.on('error')` nollade kartan vid **vilket** fel som helst, även ett tappat tile-anrop. Nu stänger bara fel före
  `load` (stil, token) av kartan; efter start loggas felen och kartan fungerar vidare. Verifierat i webbläsare:
  Mapbox blockeras efter start → kartan står kvar (förut: felruta)
- Felläget i Utforska skrevs över av `renderExploreVenues` vid skärmbyte (introanimationen ritar om listan), så ett
  serverfel såg ut som 28 tomma ställen. `renderExploreVenues` visar nu själv felläget vid fel utan data — e2e-testet
  "Serverfel … utan data" går igenom igen
- "Radera min data" misslyckades för alla i produktionen: `stop_on_my_way` finns inte, och `reports` saknar
  delete-policy. Nu ett anrop, `delete_my_data(p_user_id)`; `localStorage` rensas bara vid svar utan fel. Två e2e-tester
  i `e2e/app.spec.js` ("5. Radera min data")
- Död kod borttagen: `computeConfidence`, `toggleWatch`, `renderVenueCard`, `renderSparkline`, `formatAbsTime`, plus
  `BAR_SVG`/`CLUB_SVG`, `STATUS_Y` och CSS för `.vcard`/`.heart-btn`
- `unknown` hade två färger; `STATUS_COLORS` ersatt av `getStatusColor()`. Kartsökningens prick var grå för fria ställen
  (`STATUS_COLORS` saknade `none`)
- `limit(100)` → `limit(1000)` (PostgREST:s tak), med varning i konsolen om `count` överstiger det lästa (B-05)
- Realtime + pollning: en realtime-händelse ger en samlad läsning 1–4 s senare (en skur = en läsning per klient).
  Pollningen är reserv — var 30 s utan realtime **eller efter ett fel** (realtime säger SUBSCRIBED långt efter att
  telefonen tappat nätet), varannan minut annars, och direkt vid `online`. Historiken läses om var 30:e minut, inte vid
  varje insert
- Granskningen 2026-10-30 (allt rättat):
  - "Bäst nu" valde aldrig ett ställe utan kö (`'free'` mot `'none'`) och räknade uppföljningar som färsk mätning
  - En rad i Live öppnade ett trasigt kort (sträng i stället för venue-objekt till `openVenueCard`)
  - Kartan och "Bäst nu" stod kvar som färska vid serverfel — `renderLoadFailure` ritar nu om dem
  - "På väg" utan GPS hittade på 15 min och skickade dem till servern
  - `increment_points` anropas inte längre; tacket väntade på ett anrop som alltid misslyckades. Dubbeltryck skickade
    två rapporter (`_reportSending`)
  - "Brukar vara …" räknade bort alla "Ingen kö"-rapporter och jämförde timmar fel efter midnatt (nu `nightKey`)
  - Borttaget: Kvällsplanering, det dolda "Nära dig"-arket, Bevaka, offline-bannern, serverkopian av favoriter och
    ett tiotal döda funktioner/exporter med CSS (≈480 rader)
- Djupgranskningen 2026-10-31 (allt rättat): stängda ställen såg öppna ut; kartan och kortet visade data äldre än 45 min;
  ett sent "Jag är inne" förstörde dörrtakten; testläget skickade riktiga rapporter; prognosen avgjordes av ordningen
  mellan tre rapporter; listan, ett öppet kort och "Bäst nu" stod kvar som färska vid fel, väckning och ny data; positionen
  lästes en gång; "Bäst nu" skickade folk 4 km för att slippa 10 min kö; kluster glödde av gammal data; ingen
  installation på iPhone (SVG-ikon, data:-manifest); listan gick inte att nå med tangentbord. E2E-testerna kör nu på en
  fast kvällstid (`E2E_NOW` i `e2e/support.js`), annars berodde de på när de kördes
- Tredje granskningen 2026-11-01 (allt rättat): Rapportera-fliken kringgick kö-sessionens spärrar (nu uppföljning i
  samma session); rader utan data var olästa (bara siffran tonas); Live räknade "Inne efter" från en utgången rapport;
  felrutan på kartan följer `_loadState` (`updateConnectionToast`) och "Försök igen" prenumererar inte två gånger;
  kartans puls bara på kartskärmen; vågor bara för rapporter <2 min; pillarnas intro väntar på data; skeletten bara vid
  första laddningen; radering stoppar "På väg"; venue-kortet rullar i stället för att växa över kanten; dialogerna har
  `role="dialog"` och fokus; toasten radbryts och har `role="status"`; tryckytor ≥44 px; död CSS och oanvända variabler bort
- Granskningen av "AI-utseende" 2026-11-02: introduktionsrundturen borttagen (kom tillbaka 2026-11-16 utan overlay, se
  "Rundturen" under Mönster); färgad vänsterkant och tonad bakgrund borta från Lista, Live och "Bäst nu"; inga tankstreck i synlig text
  (korta meningar i stället); rubriker i vanlig skrift, ingen "Färska rapporter 17" (färskhetsraden säger det); steg 2
  utan gråa staplar, stegräknare och monospace; samtycket är två meningar och en länk; Live-ikonen
  är en aktivitetslinje, inte wifi; testlägets etikett ligger under kort och ark
- Tabellerna har `create table` i repot: `supabase/migrations/20260901000000_baseline.sql` (läst ur produktionen
  2026-11-12). Hela kedjan av migreringar går igenom mot en tom Postgres. `reports` har index på `(user_id, created_at)`
  för `reports_guard` och på `(reporter, created_at)` för profilens historik (`20261112000000_reports_indexes.sql`)
- Inför App Store 2026-11-12 (`20261112010000_launch_hardening.sql`): kommentarerna borta (fri text kräver filter,
  anmälan och blockering, regel 1.2; `reports_no_comment` nollar dem på servern); notisens titel ur `venue-names.js`
  i stället för rapportens `venue_name`; push-prenumerationer bara till webbläsarnas push-tjänster; kartans
  © Mapbox © OpenStreetMap påslagen igen; `IS_NATIVE_APP` (Capacitor) döljer hemskärmsrutan, notisraden och "Safari".
  Lägger du till kommentarer igen: bygg filter, anmälan och blockering först

## Vidare läsning

| Dokument | Innehåll |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Systemstruktur, dataflöde, beroenden, flaskhalsar |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Tabeller, fält, localStorage, säkerhet och behörigheter |
| [docs/QUEUE_LOGIC.md](docs/QUEUE_LOGIC.md) | Köberäkningen i detalj, med verifierade räkneexempel |
| [docs/TESTING.md](docs/TESTING.md) | Testerna, vad `check.js` bevisar och inte, buggen testerna hittade |
| `tests/harness.js` | Hur testerna läser modellen ur `src/main.js` utan att flytta kod |
