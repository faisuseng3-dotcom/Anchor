# QueueBar — Datamodell

Verifierad mot koden 2026-10-18 på grenen `redesign` (HEAD `28040f2`).

> ## Var schemat finns
>
> Hela schemat ligger i `supabase/migrations/`. Tabellerna `reports`, `favorites`, `user_profiles` och `report_votes`
> skapades i webbgränssnittet; `20260901000000_baseline.sql` återger dem som de var innan migreringarna 2026-11-11 (läst ur
> produktionen med `npx supabase db query --remote=awwmfsjsrjktekmbgadx --read-only`), och migreringarna efter den är
> ändringarna sedan dess.

Inga nycklar, lösenord eller produktionsdata återges i detta dokument. Supabase-URL och den publika
anon-nyckeln ligger i klartext i `src/main.js`; se säkerhetsavsnittet längst ned.

---

## 1. `VENUES` — ställena

**Ställena ligger inte i databasen.** De är en hårdkodad array på 310 objekt i
`src/main.js`. Att lägga till, ta bort eller flytta ett ställe är en **kodändring och en
deploy**, inte en databasuppdatering.

| Fält | Typ | Exempel | Används av |
|---|---|---|---|
| `id` | string, primärnyckel | `'spy-bar'` | Kopplar rapporter till ställe. Hamnar i `onclick`-attribut. |
| `name` | string | `'Spy Bar'` | Visas överallt. Behandlas som betrodd (ej escapad). |
| `address` | string | `'Birger Jarlsgatan 20'` | Visas i venue-kort, sökbart (poäng 20). |
| `area` | string | `'Östermalm'` | Visas, sökbart (poäng 30–40), gruppering. |
| `type` | `'bar'` \| `'klubb'` | `'klubb'` | Filter i Utforska, väljer kartikon (glas/not). |
| `lat`, `lng` | number | `59.3360, 18.0730` | Kartnål, avstånd och gångtid (`distanceKmTo`), "Bäst nu". |
| `closing` | `HH:MM` \| `null`, eller sju sådana måndag–söndag där `false` = stängt den kvällen | `'05:00'`, `[false, false, '05:00', '05:00', '05:00', '05:00', false]` | `closingTonight()` → `minutesToClose()` / `isClosed()` → "Stängt", "Stänger 01:00", "Bäst nu", "hinner du". Natten hör till dagen den började. `null` = okänd: aldrig "Stängt", ingen stängningsrad. |
| `opening` | samma form som `closing`; `false` exakt där `closing` är `false` | `'17:00'`, `[false, false, false, '22:00', '22:00', '22:00', false]` | `openingTonight()` → `isClosed()`: stängt från 12:00 till kvällens öppning ("Öppnar 17:00 · stänger 03:00" på kortet, `opensLater`); öppnar stället före lunch (07:00) är det öppet från dess öppning samma dag (`morningOpen`). Kortets tider: "Öppet 17:00–03:00", "Stängde 03:00 · öppnar 17:00". Före 06:00 räknas som efter midnatt ('00:00' = kvällens slut). `null` = okänd: som utan öppning, bara "Stänger 03:00". |
| `pace` | `'slow'` \| `'normal'` \| `'fast'` | `'slow'` | **Startgissning för dörrtakt** innan mätningar finns. Se [QUEUE_LOGIC.md](QUEUE_LOGIC.md). |

Alla 316 objekt har samtliga tio fält (test i `tests/venues.test.js`). 32 av dem är dolda, se nedan. Fyra dolda
2026-11-11 för att webbplatsen var död eller kapad (Fou, Rose, Corner Club, Corner Bar); öppnar de, ta bort raden.

### Var ställena kommer från

- **De 28 ursprungliga** (id som `spy-bar`, `kristall`) är handskrivna. Deras `pace` är bedömningar; `closing` kommer ur
  OSM där stället finns där (Spy Bar, Sturecompagniet, Patricia m.fl.), annars är den också en bedömning.
- **280 från OpenStreetMap** (`amenity=bar|pub|nightclub` inom bboxen i `scripts/fetch-osm-venues.mjs`,
  körd 2026-11-03), utom de som redan fanns under samma namn (även "The Soap Bar" = Soap Bar). © OpenStreetMap-bidragsgivare, ODbL.
  - `type`: `nightclub` → `'klubb'`, `bar`/`pub` → `'bar'`. `pace`: `'normal'` för klubb, `'fast'` för bar.
  - `address`: OSM:s egna `addr:*`-taggar, annars närmaste OSM-adress inom 40 m, annars gatan.
  - `area`: stadsdel från Nominatim.
  - `closing`: stängning per kväll ur OSM:s `opening_hours` (2026-11-11, ur `data/venues_candidates.json`). ";" skriver
    över, "," lägger till, en dag som inte nämns är stängd, utom mellan två öppna dagar (troligen utelämnad, då `null`).
    Samma tid alla dagar skrivs som en tid. Saknas den, eller går den inte att tolka ("17:00+", veckonummer), är den
    `null`. Ingen gissning: en gissad tid visade öppna ställen som stängda. Jolo fick fredag–lördag `null`
    för hand (saknas i OSM). 2026-11-16 fylldes 38 tider i ur ställenas egna sidor eller Thatsup; 6 stängda för gott
    raderades och 7 säsongstängda/privata/troligen stängda dolda. Kvar med `null`: 25 synliga ställen.
  - `opening` (2026-11-30, engångsskript, ej incheckat): ur samma `opening_hours` (ställe matchat på namn inom 500 m,
    eller namn som delsträng inom 40 m) med samma regler. Per dag väljs passet som slutar på just den dagens `closing`
    (kvällspasset, inte lunchen); `false` där `closing` är `false`, `null` där `closing` är `null`. Finns inget sådant
    pass (OSM säger annat än `closing`, t.ex. de handifyllda), eller ingen OSM-tid, är den `null`.
  - 2026-11-30 fylldes öppning och stängning i för 82 ställen ur ställenas egna sidor, Thatsup, nightli m.fl.; källa
    och datum per ställe i `data/opening_hours_sources.json`. En källa ersätter bara dagar den anger; `opening` sätts
    till `null` där den säger stängt men `closing` säger öppet. 4 stängda/flyttade dolda (Bar Brooklyn, Florabaren,
    Mister Plankstek, Spice99). Synliga: 258 med känd öppning alla öppna kvällar, 11 delvis, 15 ingen (ingen källa).
  - Kedjor med samma namn (The Bishops Arms, O'Learys) får gatan efter namnet: "The Bishops Arms, Vasagatan".

### Stängda ställen

- **Permanent stängda** raderas ur `VENUES`: Gro, Gemla Vinbar, El Clasico, Ben's Bar, Jacqueline's, Proseccobaren (2026-11-03).
- **Tillfälligt stängda eller oklara** står i `HIDDEN_VENUES` med skäl och tas bort ur `VENUES` när appen startar, så
  de syns inte någonstans. Rapporter med deras `venue_id` filtreras bort av `loadReports` som alla okända id.
  Öppnar stället igen: ta bort raden i `HIDDEN_VENUES`.

### Verifierade problem i venue-datan

- **Täta kvarter**: runt Stureplan och i Gamla stan ligger ställen några meter isär. Krockande pillar visas som en pill
  med "+N" (`declutterPills`) tills man zoomar in; Hell's Kitchen och Sturecompagniet (3 m) skiljs inte ens vid zoom 18.
- *(rättat 2026-11-03)* Nio av de 28 ursprungliga låg 79–398 m fel. Nu har de OSM:s position, kontrollerad mot adressen
  med Nominatim (inom 27 m). Café Opera (81 m) är orättad eftersom den är dold.
- OSM vet inte om ett ställe har stängt för gott. Ett nedlagt ställe syns tills någon tar bort det ur `VENUES`.

`tests/venues.test.js` kontrollerar fält, unika id/namn/koordinater och att allt ligger i Stockholm.
`scripts/check.js` kontrollerar att 17 testdata-id:n finns och att varje objekt har `pace`.

---

## 2. `reports` — körapporterna

Den enda tabell appen både läser och skriver i stor omfattning.

### Kolumner appen använder

| Kolumn | Skrivs av klienten | Läses | Innehåll |
|---|---|---|---|
| `id` | nej | nej | uuid, primärnyckel, `gen_random_uuid()` |
| `created_at` | **nej** | ja, överallt | Sätts av triggern `reports_guard` (`now()`), oavsett vad klienten skickar. All färskhetslogik bygger på den. |
| `venue_id` | **ja** | ja | Matchar `VENUES[].id`. Hamnar i `onclick` — se XSS-noten nedan. |
| `venue_name` | **ja** | ja (reserv) | Denormaliserat namn. Escapas vid rendering. |
| `user_id` | **ja** | **nej** | Slumpat id från `localStorage.qb_user_id` (`getUserId`, 128 bitar). **Hemligt:** anon får inte läsa kolumnen, och id:t är nyckeln till `delete_my_data`. |
| `reporter` | nej | ja, bara aktiva rader | `sha256(user_id)`, satt av `reports_guard`. Prognosens "≥3 överens" och spärren. Klienten sparar sin egen från svaret på första rapporten (`qb_reporter`). Finns inte i `report_history()`. |
| `queue_status` | **ja** | ja | `'none'`\|`'short'`\|`'medium'`\|`'long'`. Beräknas i klienten med `waitToStatus()`. Servern kräver `people_ahead` på en kömätning (`ahead_required`) och att `'none'` ⇔ 0 framför (`status_mismatch`); kartan visar aldrig en status utan antal. |
| `people_ahead` | **ja** | ja | Heltal: knappens **mittvärde** (0, 5, 17, 37 eller 60), inte ett exakt antal. |
| `report_type` | **ja** | ja | `'initial'` \| `'followup'` \| `'entered'` \| `'refused'` \| `'left'`. Saknas på äldre rader → behandlas som `'initial'`. |
| `queue_session` | **ja** | ja | `'qs-<base36>-<slump>'`. Binder ihop en persons mätpunkter i samma kö. |
| `expires_at` | ja, men skrivs över | ja (filter) | `created_at + 45 min`, satt av `reports_guard`. `loadReports` filtrerar på den. |
| `comment` | nej | nej | Borttagen 2026-11-12: fri text som andra ser kräver filter, anmälan och blockering (App Store 1.2). Triggern `reports_no_comment` sätter den till `null`; kolumnen och läsrätten står kvar för gamla flikar. |
| `near_venue` | ja | ja | `true` inom 300 m (med GPS-osäkerheten), `false` längre bort, `null` utan position. `true` väger före `null`, som väger före `false` (`estimateWait`, `qbar_estimate`). |

Begränsningar i databasen: `people_ahead` 0–200, `queue_status` och `report_type` bara de kända värdena.
`reports_guard` (BEFORE INSERT, security definer) spärrar en ny `initial` inom 5 min från samma `user_id`
(`rate_limited`) och kräver att uppföljningar hör till en egen, öppen session (`session_*`, `too_soon` under 3 min).
Index: `created_at`, `expires_at`, `venue_id`, `(venue_id, created_at desc)`, `(user_id, created_at)` (spärren,
raderingen) och `(reporter, created_at desc)` (profilens historik).

### Så här används `people_ahead`

Värdet är **inte** ett antal personer användaren räknat. Det är mittvärdet i det intervall
användaren tryckte på (`AHEAD_BUCKETS`, `src/main.js`):

| Knapp | Lagrat `people_ahead` | Intervallbredd |
|---|---|---|
| Ingen kö | 0 | 0 |
| 1–9 | 5 | 9 |
| 10–24 | 17 | 15 |
| 25–49 | 37 | 25 |
| 50+ | 60 | 30 |

Databasen tar bara emot de här fem värdena (`reports_people_ahead_buttons`, null går igenom).

Bredden används när samma person rapporterar samma intervall två gånger: rörelsen är då okänd men
mindre än intervallets bredd. Detta är avsiktligt och ska inte "städas bort".

### Rapporttyperna

```
initial    Mäter kölängden. Startar en queue_session (inte vid "Ingen kö", och inte när man är långt
           från stället — isFarFrom, >300 m minus GPS-noggrannhet). Enda typen som räknas som en
           kömätning (isQueueReport). Ger 10 poäng. Har man redan en session på samma ställe blir
           rapporten i stället en followup/entered.
followup   "Står du kvar?" — en ny position i SAMMA kö. Mäter hur snabbt kön rör sig.
           Räknas INTE som en kömätning. Minst 4 min mellan varje, max 4 stycken.
entered    "Jag är inne" — people_ahead = 0. Avslutar sessionen, ger den verkliga
           väntetiden och används för kalibrering. Ger 5 poäng. Mer än 20 min efter senaste
           punkten (QS_STALE_GAP) frågar bannern "Kom du in nyss?"; "Tidigare" avslutar
           sessionen lokalt utan att skicka (en sen tryckning gav takten 0,53 i stället för ~2,5).
refused    "Kom inte in" (krysset i bannern) — nekad i dörren. people_ahead = 0: kön nåddes, så takten och
           kalibreringen räknar den som entered. Mer än 20 min efter senaste punkten: people_ahead null.
           Avslutar sessionen.
left       "Gav upp" (krysset i bannern) — people_ahead null, ingen mätpunkt. Avslutar sessionen.
```

Inga rapporter skickas i testläge ("Testläge — inget skickas") och stängda ställen går inte att
rapportera.

### Läsfrågor

| Funktion | Fråga | Gräns |
|---|---|---|
| `loadReports` | `select * where expires_at >= nu order by created_at desc` | **limit 1000** (B-05) |
| `loadHistoricalPatterns` | `rpc('report_history')` med `select venue_id, people_ahead, created_at where created_at >= 8 v, report_type = 'initial' order by created_at desc` — statusen räknas i klienten ur antalet och ställets `pace` (inte ur `queue_status`); "Ingen kö" räknas med, kvällen just nu (senaste 12 h) räknas bort | **limit 1000** |
| `loadHistoricalRates` | `rpc('report_history')` med `select venue_id, queue_session, people_ahead, report_type, created_at where queue_session not null, created_at >= 8 v order by created_at desc` | **limit 1000** |
| `loadUserHistory` | `rpc('my_reports', { p_user_id })`: egna rapporter, nyast först — profilen räknar unika kö-sessioner; "–" medan den hämtar eller om den misslyckas | ingen |

---

## 3. `favorites`

| Kolumn | Skrivs | Läses |
|---|---|---|
| `user_id` | nej | nej |
| `venue_id` | nej | nej |

**Tömd och stängd 2026-11-11** (`supabase/migrations/20261111010000_lock_legacy_tables.sql`). Policyn var
`ALL using (true)`: vem som helst kunde läsa, ändra och radera allas favoriter. Nu finns ingen policy, så RLS nekar
allt. Favoriter finns i `localStorage.qb_favorites` och följer inte med mellan enheter. Med notiser på finns en kopia i
`push_subscriptions` (nedan), som bara servern läser.

---

## 3b. `push_subscriptions` — notiser om favoriter

Schemat finns i repot: `supabase/migrations/20261111000000_push_subscriptions.sql`. Uppsättning: `supabase/README.md`.

| Kolumn | Innehåll |
|---|---|
| `endpoint` (pk) | Telefonens notisadress hos Apple/Google |
| `p256dh`, `auth` | Nycklarna som notisen krypteras med |
| `user_id` | Samma anonyma id som i `reports`; den egna rapporten ger ingen notis |
| `venue_ids` | Favoriterna, skrivs om vid varje ändrad favorit (`syncPushFavorites`) |
| `short_venue_ids` | "Säg till när kön är kort" (`qb_short_alerts`): notis bara när kön blir kort eller försvinner (`shortAlertFor`); skrivs med favoriterna. Bara ställen i `venues`, högst 50 |

RLS är på utan policyer: anon når tabellen bara via `save_push_subscription` (slå på / uppdatera favoriter),
`delete_push_subscription(p_endpoint)` (stäng av) och `delete_my_data` (Radera min data). Edge Function
`notify-favorites` läser med service role. En rad vars adress svarar 404/410 tas bort när den försöker skicka.

---

## 4. `user_profiles`

**Tömd och stängd 2026-11-11**, som `favorites` och `report_votes` (samma migrering; alla tre hade `ALL using (true)`).
Appen rör inte tabellerna. Poängen räknas i klienten i `updateProfileStats()` ur de egna rapporterna.

---

## 5. `on_my_way`

Tabell och funktioner: `supabase/migrations/20261111040000_on_my_way.sql` (fanns inte i produktionen före 2026-11-11, så
"N på väg" hade aldrig visats). En rad per `user_id`, giltig till beräknad ankomst + 15 min (gångtiden högst 60 min).
`delete_my_data` raderar den också.

## 5b. Qbar för krogar: `venue_accounts`, `venue_notes`, `venue_stats()`

`supabase/migrations/20261118000000_krog.sql`, körd i produktionen 2026-11-18. Sidan är `krog.html` (`src/krog.js`).

| Del | Vem når den | Innehåll |
|---|---|---|
| `venue_accounts` | ingen (RLS utan policyer); läggs till för hand | e-post (gemener) → `venue_id`, och `pace` kopierad ur `VENUES` (dörrtaktens startgissning) |
| `venue_notes` | alla läser; skrivs bara via `save_venue_note` | en rad per ställe: `entry`, `guestlist`, `tonight`, `updated_at`. Appen visar bara rader sparade efter kvällens 06:00 (`loadVenueNotes`), som "Från stället ✓" i kapseln |
| `krog_venue()` | bara funktionerna | inloggat ställe: `auth.uid()` → `auth.users` med **bekräftad** e-post → `venue_accounts` |
| `venue_stats()` | `authenticated` med avtal | JSON med bara sammanställda siffror: `now` (text, status, antal färska), `on_way` (null under 3), `reports_tonight`/`reports_last_week`, `tonight`/`last_week` (29 värden 20:00–03:00, null utan minuter), `heat` (snitt per veckodag och timme, 8 veckor, minst två kvällar) |
| `qbar_rates`, `qbar_prior`, `qbar_estimate` | bara funktionerna | `sessionRates`, `historicalRateFor` och `estimateWait` (med `formatWait`/`reportedText`/`waitToStatus`) i SQL. `tests/krog.test.js` jämför dem med `src/main.js` i en riktig Postgres (PGlite) |

Ingen funktion i modellen läser `venue_notes`: ett ställe kan inte påverka väntetiden. Ett inloggat ställe
(`authenticated`) har ingen rätt alls på `reports` (`20261118010000_krog_no_direct_reports.sql`); appen kör som anon.
Demoställe: `qbar-demo` (`supabase/demo-krog.sql`), finns inte i `VENUES` och syns därför aldrig i appen.

## 5c. Publiken: `crowd_entries`, `crowd_add`, `crowd_mix`

`supabase/migrations/20261209000000_crowd.sql`. Kortets "Publik: 55% män / 45% kvinnor · Baserat på 22 frivilliga
rapporter senaste timmen" (`crowdText`, `#vc-crowd`).

| Del | Vem når den | Innehåll |
|---|---|---|
| `crowd_entries` | ingen (RLS utan policyer) | `venue_id`, `gender` (`m`/`k`/`x`), `token` = sha256(user_id:venue_id), `created_at`. Raderas efter en timme (pg_cron `qbar-publik`, var 15:e min). Inget id, ingen session, aldrig i `reports`, arkivet eller `venue_stats()` |
| `crowd_add(user_id, session, gender)` | anon | Efter "Jag är inne" (`sendCrowd` i `recordEntered`), bara med `qb_gender` satt. Räknas bara om sessionen är telefonens egen, kömätningen hade `near_venue = true`, "inne" kom ≥2 min efter den och är ≤5 min gammalt, och samma token inte räknats senaste timmen. Svarar likadant oavsett |
| `crowd_mix()` | anon | Per ställe `men`, `women`, `nonbinary` senaste timmen, bara från 10 rapporter; icke-binära räknas (även i tröskeln) först från 5 |

`delete_my_data` och `delete_my_report` tar också rösten (token räknas om ur id:t). Restrisk: "inne"-raden syns för anon i
45 min med `reporter`, så den som bevakar `crowd_mix` när en ny "inne"-rad dyker upp kan se vilket kön den hade.

---

## ~~6. `increment_points` — en RPC som inte finns~~ — åtgärdat

`submitReport` och `queueSessionEntered` anropade `supabase.rpc('increment_points', …)`, en funktion
som inte finns i databasen. Felet var tyst (returvärdet kontrollerades inte) och poängen beräknas
ändå i klienten. Anropen är borttagna; appen anropar inte längre någon poäng-RPC.

---

## 7. Klientens lagring (`localStorage`)

| Nyckel | Innehåll | Konsekvens om den försvinner |
|---|---|---|
| `qb_user_id` | `'user-<tid>-<slump>'`, skapas vid första besöket | **All historik, alla poäng och all raderingsmöjlighet tappas permanent** |
| `qb_queue_session` | Aktiv kö-session: id, ställe, senaste antal, antal uppföljningar | Sessionen kan inte följas upp eller avslutas |
| `qb_on_my_way` | Aktivt "På väg"-läge | Bannern försvinner, servern har kvar posten tills den löper ut |
| `qb_pending_report` | Rapport som inte nådde fram (ingen täckning): ställe, antal, när. Skickas vid `online`, väckning och pollning, bara inom 3 min | Rapporten skickas inte |
| `qb_favorites` | Array med venue-id | Favoriterna försvinner (de läses inte från databasen) |
| `qb_testdata` | `'1'` = testdata på (Alt + 2) | — |
| `qb_consent` | `'true'` när informationsrutan bekräftats ("Jag förstår"); inget annat värde sätts | Informationsrutan visas igen |
| `qb_tour_done` | `'1'` när rundturen efter samtycket är klar eller avbruten | — (rundturen startar bara från "Jag förstår") |
| `qb_install_dismissed` | PWA-prompten avvisad | — |
| `qb_push` | `'1'` = notiser påslagna här | Profilen visar "Av"; prenumerationen finns kvar tills den slås på igen |
| `qb_push_dismissed` | Rutan "Få notiser" efter en ny favorit stängd med × | — |
| `qb_gender` | `'m'`/`'k'`/`'x'` = räknas i publiken efter "Jag är inne"; saknas = "Vill inte säga" | Räknas inte i publiken |
| `qb_gender_asked` | `'1'` när frågan om kön efter rundturen besvarats | Frågan kommer igen efter nästa hela rundtur (om inget kön är valt) |
| `qb_qd_prompted` | `'1'` när frågan "Vill du att Qbar frågar och mäter kön…?" visats efter en rapport | Frågan kommer igen efter nästa rapport (iOS-appen, Köfrågor av) |
| `qb_impact_seen` | Senaste "Dina rapporter visades N gånger" som visats som toast | Toasten visas igen vid nästa start |
| `qb_viewed` | `{ venueId: ms }`: kort som räknats som visning (`venue_view`) senaste 10 min | En visning till kan räknas för samma kort |

**I iOS-appen, utanför webbvyn (`UserDefaults`, `ios/App/App/QueueDetect.swift`, `AppAttest.swift`):** köfrågan och
kömätningen (docs/KOMATNING.md). `qd_enabled`, `qd_venues` (id, namn, lat, lng, dörr), `qd_exclude` (hållplatser),
`qd_beacons`, `qd_api` (Supabase-URL och publika nyckeln), `qd_night` + `qd_asked` + `qd_asks` (kvällens frågor),
`qd_regular` (starter per ställe, 5 veckor), `qd_outbox` (osända anrop, högst 6 h), `qd_attest_key` + `qd_attest_token`
(App Attest). Ingen position sparas. "Av" i Profil och Radera min data tar bort alla `qd_*`.

**Kömätningen på servern** (`20261215000000_queue_dwells.sql`, `20261215010000_door_and_calibration.sql`):
`queue_dwells` (slumpat id per kö, kandidatställen, start till minuten, slut, minuter, utfall, bekräftad, gästlista,
attesterad, nätkod som nollas efter 24 h; inget användar-id, ingen position), `attest_keys` (nyckel per installation,
raderas 90 dagar efter senaste användning), `venue_views` (ställe + tid, 30 dagar), `venue_rewards`, `venue_beacons`,
`door_ticks` (64 dagar), `venue_calibration`. Alla bara läsbara via RPC; se docs/KOMATNING.md.

---

## 8. Säkerhet och behörigheter

### Verifierat i produktionen 2026-11-11

1. **`user_id` sätts av klienten** och är hemligt: anon får läsa alla kolumner i `reports` utom `user_id`
   (`supabase/migrations/20261111030000_hide_user_id.sql`, körd 2026-11-11 efter att klienten driftsatts). De gamla
   "user-…"-id:na, som var läsbara, byttes på servern mot nya som ingen känner till; klienten byter själv ut ett
   "user-…"-id (`getUserId`).
2. **Spärren mot dubbelrapportering finns på servern** (`reports_guard`): 5 min per `user_id`, och högst 50 kömätningar
   i timmen per nät (IP-adressen hashad med hemligt salt, sparad en timme i `report_ip_log`). Ett nytt id räcker alltså
   inte för att fylla ett ställe; ett nytt nät gör det. Mer kräver inloggning eller captcha.
3. **`expires_at` och `created_at` sätts av servern.**
4. **`queue_status` beräknas i klienten** och skickas med. Servern kräver bara att `'none'` ⇔ 0 framför
   (`status_mismatch`); i övrigt kan den vara vilken känd status som helst. Därför läser varken kartan, listan eller
   "Brukar vara" den: allt räknas ur `people_ahead`.
5. **Radera min data** är ett anrop: `delete_my_data(p_user_id)` (security definer) raderar dina rader i `reports`,
   `push_subscriptions`, `on_my_way` och `crowd_entries`. Bara vid svar utan fel rensas `localStorage`. Låst fast av "5. Radera min data" i
   `e2e/app.spec.js`. Förut stoppade `stop_on_my_way` (som inte finns) och den saknade delete-policyn varje radering.
   **Ångra** din senaste kömätning: `delete_my_report(p_user_id, p_report_id)`, bara din egen, bara `initial` under 45 min,
   och resten av kö-sessionen följer med (`supabase/migrations/20261111050000_delete_my_report.sql`).

6. **Nycklar i klartext i källkoden** (`src/main.js`): Supabase-URL och anon-nyckel, avsedda att vara publika och
   skyddade av RLS (punkt 1–5 och migreringarna i `supabase/migrations/`). Mapbox-tokenen finns inte i repot:
   `import.meta.env.VITE_MAPBOX_TOKEN`, på webben "Qbar webb" (URL-begränsad, satt i Vercel-projektet), i iOS-appen och
   på datorn "Qbar app" ur `.env` (obegränsad: appen skickar ingen adress att begränsa på).

### XSS

Stängd för databastext, men beroendet är indirekt och värt att skydda:

| Fält | Skydd |
|---|---|
| `venue_name` | `escapeHtml()` |
| `venue_id` | **Inget escapande.** Säkert bara därför att `loadReports` filtrerar bort okända venue_id, så värdet alltid är ett av de kända i `VENUES` (bara `[a-z0-9-]`, låst av test). Tas filtret bort öppnas en injektionsväg via `onclick`-attributet. |
| `user_id` | Renderas aldrig, och kan inte läsas |

### Vad som inte kunnat verifieras

- Baslinjen är inte körd mot ett riktigt Supabase-projekt, bara mot en tom Postgres med stubbar för `anon`,
  `authenticated`, realtidsflödet och `pg_cron`
