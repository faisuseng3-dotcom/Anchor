# Kömätningen: automatiska köer från telefoner, svar och krogar

Målet: köer ska flöda in automatiskt vid barerna och klubbarna, så pålitligt och exakt som möjligt. Tre källor vägs ihop:

1. **Telefoner i bakgrunden** (iOS, Profil → Köfrågor, plats "Alltid"): märker när någon köar och mäter hur länge.
2. **Svar med ett tryck**: köfrågan, "Är kön kvar?" till förbipasserande, köklockan på låsskärmen, QR/NFC vid kön.
3. **Krogarna**: dörräknare, Bluetooth-sändare vid dörren, belöningar.

Inget namn, ingen position och ingen rutt lämnar telefonen. En kömätning har ett slumpat id per kö (inte per telefon).

---

## 1. Telefonen (`ios/App/App/QueueDetect.swift`, `QueueDetectRules.swift`)

Fönster: fredag–lördag 21–03 (Stockholm). Utanför fönstret görs ingenting.

**Start (köfrågan).** Telefonen står nästan stilla (≤20 m) i 5 min, högst 40 m (+ GPS-osäkerhet, högst 30 m) från ett
ställes **dörr** (`door` om den finns, annars ställets punkt). Dessutom krävs:

| Regel | Varför | Hur |
|---|---|---|
| **Kom gående** | Boende, personal, den som sitter inne | ≥80 steg (CMPedometer) under 15 min före första stilla punkten. Utan rörelsebehörighet: någon GPS-punkt ≥50 m från den stilla punkten tidigare i samma mätning |
| **Inte stamställe** | Personal | Har telefonen startat en kömätning på stället 2 tidigare kvällar inom 5 veckor: ingen fråga och ingen mätning där (`qd_regular`, bara i telefonen) |
| **Inte hållplats/taxi** | Nattbussen | Ligger en undantagspunkt (`exclude`) ≤15 m från den stilla punkten och närmare än dörren: ingenting |
| **Högst 2 frågor per kväll** | Notiströtthet | Därefter mäts kön tyst, utan fråga |

**Grannställen.** Kandidater = ställen inom avståndet ovan, närmast först, högst 3. En kandidat: notisen `QUEUE_ASK`.
Flera: `QUEUE_PICK:<id1>,<id2>[,<id3>]` med ställenas namn som knappar (kategorin skapas i telefonen och läggs till de
befintliga). En obesvarad mätning med flera kandidater sparas men räknas inte (servern vet inte vilket ställe).

**Mätningen live.** Vid start skickas `dwell_start` (väntat hittills = första stilla punkten → nu, backdaterat). Svar →
`dwell_answer`/`dwell_cancel`. Slut → `dwell_end` med utfall:

| Utfall | Signal |
|---|---|
| `in` | Bluetooth-sändaren för stället börjar höras (sätt den innanför dörren: hörs den redan från kön räknas den inte), lufttrycket ändras ≥3 m inom 60 s (en trappa; vädret ändrar trycket långsammare), GPS-osäkerheten hoppar (2 punkter i rad >35 m när köns median var ≤20 m), eller användaren tryckte "Jag är inne" (`QueueDetect.entered`) |
| `left` | >80 m från dörren. Tiden räknas till sista punkten inom 40 m |
| `unknown` | 60 min utan annat slut. Räknas aldrig som kötid |

Kön får röra sig: mätningen slutar inte för att man flyttat sig framåt, bara på signalerna ovan. iOS bevakar de 15
närmaste ställena som områden (gränsen är 20 per app; 5 platser hålls för sändare).
Batteri: 10 m-noggrannhet och `distanceFilter` 5 m efter starten; GPS av vid slut. Allt som inte kunde skickas sparas
(`qd_outbox`, högst 6 h) och skickas vid nästa tillfälle; RPC:erna tål omsändning.

**"Är kön kvar?"** Vid ett nytt område (fönstret, `venues_to_check()` hämtas då) och telefonen går förbi (rör sig,
inte stilla 2 min) inom 40 m från ett ställe vars senaste rapport är 15–45 min gammal: notisen `QUEUE_CHECK`. Räknas
in i de 2 frågorna.

### Pluginet `QueueDetect` (JS ↔ telefon)

| Metod | In | Ut |
|---|---|---|
| `status()` | – | `{ enabled, motion: 'granted'\|'denied'\|'unknown' }` |
| `enable(o)` | `venues: [{id, name, lat, lng, door?: [lat, lng]}]`, `exclude: [[lat, lng]]`, `beacons: [{venueId, uuid, major, minor}]`, `api: {url, key}` | `{ enabled }` (false utan "Alltid") |
| `disable()` / `skip({venueId})` | som förut | |
| `answer({dwellId, venueId, kind})` | `kind`: `'ahead'` (svarade med antal), `'guest'` (gästlista), `'no'` (står inte i kö) | |
| `entered({venueId})` | "Jag är inne" i appen | |

Notisernas `extra` (kommer som `notification.extra` i `localNotificationActionPerformed`):

| Kategori | `extra` | Knappar (`actionId`) |
|---|---|---|
| `QUEUE_ASK` | `{ venueId, dwellId, near: true }` | registreras av JS: `ahead-5`, `ahead-17`, `ahead-37`, `ahead-60`, `guest` (Gästlista), `no` (Står inte i kö) |
| `QUEUE_PICK:…` | `{ candidates: [id…], dwellId, near: true }` | skapas av telefonen: `pick-<venueId>` per ställe, `no` |
| `QUEUE_CHECK` | `{ venueId, near: true }` | registreras av JS: `check-0`, `check-5`, `check-17`, `check-37` |

`near: true` betyder att telefonen vet att den är vid stället: rapporten sparas med `near_venue = true`.

### App Attest (`ios/App/App/AppAttest.swift`)

`AppAttest.shared.token(base:key:completion:)` ger en token (`<exp>.<hex>`, 24 h) eller nil (simulator, fel). Första
gången: nyckel + attestering mot Edge Function `app-attest`, sedan försäkringar (assertions). `dwell_start` skickar
token; servern märker raden `attested`.

### Köklockan (Live Activity, `ios/App/QbarWidgets/`, pluginet `LiveQueue`)

`LiveQueue.start({sessionId, venueId, venueName, startedAt, aheadLabel})`, `update({aheadLabel})`, `end()`. Visar
ställe, antal och en klocka från `startedAt`. Knappar: "Inne" → `qbar://inne/<venueId>`, "Gav upp" →
`qbar://gav-upp/<venueId>`. iOS 16.1+.

---

## 2. Länkar (QR, NFC, köklockan)

| Länk | Gör |
|---|---|
| `https://qbar-app.vercel.app/ko/<venueId>` och `qbar://ko/<venueId>` | Öppnar snabbrapporten för stället (QR-skylten vid kön) |
| `…/inne/<venueId>` | Pågående kö på stället: "Jag är inne". Annars öppnas ställets kort (NFC-brickan vid dörren) |
| `qbar://gav-upp/<venueId>` | Pågående kö på stället: "Gav upp" |

Webben läser `location.pathname`; appen `App.addListener('appUrlOpen')` (`@capacitor/app`). Universella länkar:
`public/.well-known/apple-app-site-association` och `applinks:qbar-app.vercel.app`.

---

## 3. Servern (Supabase)

### Kömätningar (`20261215000000_queue_dwells.sql`)

`queue_dwells`: `id uuid` (slumpat per kö), `venue_id` (null tills det är entydigt), `candidates text[]`, `started_at`
(avrundad till minuten), `ended_at`, `still_min`, `outcome` (`in`/`left`/`unknown`), `confirmed`, `guest`, `attested`,
`net` (nattens nätkod som i `reports`, nollas efter 24 h). Bara servern läser tabellen.

| RPC (anon) | Regler |
|---|---|
| `dwell_start(p_id uuid, p_venues text[], p_waited_min int, p_token text default null)` | 1–3 kända ställen (inte `qbar-demo`), väntat 5–30. Finns id redan: inget händer. IP-spärr `dwell` 60/h |
| `dwell_answer(p_id uuid, p_venue text, p_guest boolean default false)` | `p_venue` bland kandidaterna, start <4 h sedan. Sätter `venue_id`, `confirmed`, `guest` |
| `dwell_cancel(p_id uuid)` | Raderar raden |
| `dwell_end(p_id uuid, p_still_min int, p_outcome text)` | Bara en gång. `still_min` 5–120 |
| `queue_live()` → `venue_id, now_n, wait_min, wait_n` | Räknade rader: entydigt ställe, inte gästlista, och (`confirmed` eller `attested` eller attestering inte påslagen: `app_secrets.attest_required`). `now_n`: olika nät med pågående mätning startad <60 min sedan. Väntan: avslutade <45 min sedan med `outcome = 'in'` och 5–60 min; `wait_min` = viktad median (bekräftade väger 2). Varje del visas först från **3 olika nät**, annars 0/null |
| `venues_to_check()` → `venue_id` | Senaste rapporten 15–45 min gammal och ingen nyare |

### Visningar, belöningar, sändare

| | |
|---|---|
| `venue_view(p_venue)` | Kortet öppnat (IP-spärr `view` 300/h). `venue_views` gallras efter 30 dagar |
| `my_impact(p_user_id)` → int | Visningar av ställen under 45 min efter dina kö-rapporter, senaste 7 dagarna |
| `venue_rewards`, `krog_set_reward(p_needed, p_reward, p_active)`, `venue_rewards_public()` | Krogens belöning: "N kvällar med rapport vid stället → belöningen" |
| `my_rewards(p_user_id)` → `venue_id, nights, needed, reward, earned` | Kvällar (06–06) med kö-rapport vid stället (`near_venue` true), senaste 90 dagarna |
| `venue_beacons`, `krog_set_beacon(p_uuid, p_major, p_minor)`, `venue_beacons_public()` | Krogens sändare (null uuid tar bort) |

### Dörräknaren och kalibreringen (`20261215010000_door_and_calibration.sql`)

| | |
|---|---|
| `door_tick(p_delta int)` | Inloggad krog: +1 sparar en rad, −1 tar bort den senaste från de senaste 5 min |
| `door_rates()` → `venue_id, rate, n` | Senaste 15 min, från 5 tick: `rate = n / 15` personer/min |
| `venue_calibration_public()` → `venue_id, factor` | Nattligt (pg_cron `qbar-kalibrering`): kvoten uppmätt kötid / modellens minuter vid starten, median, ≥5 mätningar, inom 0,5–2 |
| `venue_stats()` | Plus `measured: {now_n, tonight_n, wait_min, in_share}` och `door: {rate, n}` |

### App Attest (Edge Function `supabase/functions/app-attest/`)

`POST {op: 'challenge'}` → `{challenge}`; `{op: 'attest', keyId, attestation, challenge}` och
`{op: 'assert', keyId, assertion, challenge}` → `{token, exp}`. Kontrollen i `verify.js` (testbar i Vitest). Nycklarna
i `attest_keys` (raderas 90 dagar efter `last_used`). Token = `exp.sha256(attest_secret.exp)`; hemligheten ligger i
`app_secrets` (skapas av migreringen) och läses av både funktionen och `qbar_attest_ok(token)`. Driftsätt:
`npx -y supabase@latest functions deploy app-attest --no-verify-jwt`. `ATTEST_ALLOW_DEV=true` tar emot Xcode-byggen;
av i produktion. `app_secrets.attest_required = 'true'` slår på kravet först när riktiga telefoner har attesterats.

---

## 4. Modellen

Dörrens takt i kväll, när dörräknaren har ≥5 tick senaste 15 min: dörrtakten kläms först till 0,5–2× takten utan dörr
(`(n·uppmätt + 2·grund)/(n + 2)`, eller grunden när n = 0), så att stället inte kan styra sin egen kö; sedan
`rate = (n·uppmätt + 3·dörr + 2·grund) / (n + 5)`. Dörräknaren räknas som mätt takt (minuter får visas). `door_tick`:
högst 1 per 1,5 s per ställe (`too_fast`). Takten delas med ställets kalibreringsfaktor. Samma i `estimateWait` och
`qbar_estimate`; `tests/krog.test.js` larmar om de glider isär.

Uppmätt kötid (`queue_live`) visas när rapporterna inte ger minuter: "Kön tog ca 10–15 min · uppmätt", och
"N står i kö nu" i kortet.

---

## 5. Avstått, med skäl

- **Förtroende per telefon:** id:t är gratis att byta (Radera min data ger ett nytt), så en fuskare börjar om medan
  nya ärliga användare straffas. Överens per nät gör jobbet utan att lagra något mer.
- **Antal framför ur GPS-positionen i kön:** GPS-felet 5–15 m motsvarar 8–25 personer, mer än intervallen i
  rapporten. Dörrpunkten används i stället för avstånd och slut.
