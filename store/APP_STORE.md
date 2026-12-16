# Qbar i App Store

Texterna nedan klistras in i App Store Connect som de står.

## Läge 2026-12-16

Kontot finns (team `MMV92X5HDJ`), appen finns i App Store Connect (Qbar, Apple ID `6838267075`, bundle-id `se.qbar.app`).
Senaste bygget: **1.0 (13)**, uppladdat 2026-12-16 från datorn (se "Bygga och ladda upp"). Interna testare: gruppen
"Qbar team" i TestFlight. Inte inskickad till App Review. Bygge 1–4 har den gamla Mapbox-token: välj **9** eller senare.
7 = 6 + martiniglaset ritas i introt, vit accent i stället för blått, egna ikoner, pricken följer dig, öppettider på
kortet, Öppet nu / Mina ställen / Närmast, senaste sökningar, "brukar få kö runt …".
8 = 7 + köintervallen 1–9, 10–24, 25–49, 50+ (aldrig "Ingen kö i kö"), "Oklart läge" när rapporterna går isär.
9 = 8 + minuter bara med mätt dörrtakt (annars antalet), "Öppettider okända", "N kom inte in", adress och "Fel uppgift?
Anmäl" alltid på kortet, bakåt stänger kortet, egen rapport syns direkt, större tryckyta på kartans prickar, Rensa filter.
10 = 9 + kartan vrids med två fingrar som i Google Maps (höger musknapp eller Ctrl + dra på datorn), kompass som syns
när kartan är vriden och vrider tillbaka mot norr; ett valt ställe behåller riktningen. Testa på en riktig iPhone att
vridningen inte hackar (testerna i Chromium gick igenom; i WebKit blev testet aldrig klart).
11 = 10 + Publiken: kön väljs frivilligt (frågan efter rundturens "Klart", eller Profil → Publik) och räknas efter "Jag
är inne"; kortet visar "Publik: 55% män / 45% kvinnor · Baserat på 22 frivilliga rapporter senaste timmen" från 10
rapporter. Kräver `supabase/migrations/20261209000000_crowd.sql` (körd i produktionen 2026-12-09).
12 = 11 + köfrågan och kömätningen (docs/KOMATNING.md): frågan när man står i kö, mätningen live, köklockan på
låsskärmen (widget-target `se.qbar.app.QbarWidgets`), QR/NFC-länkar, App Attest, Rörelse och träning. Kräver
migreringarna `20261215000000` och `20261215010000` och Edge Function `app-attest` (alla i produktionen 2026-12-16)
samt App Attest och Associated Domains på App ID:t (påslagna 2026-12-16).
13 = 12 + spärr för gamla byggen: appen frågar `min_ios_build()` (`20261216000000_min_build.sql`) och ett äldre bygge
visar "Ny version av Qbar" med knappen Öppna TestFlight. Byggen före 13 har ingen spärr; de stoppas bara av Expire.

Kvar före inskick:
1. Testa bygge 9 på en riktig iPhone: att kartan inte laggar (panorera, zooma, öppna och stäng ett ställe, byt karttyp;
   strömsparläget av, det låser webbvyn på 30 bilder/s), att Profil och Rapportera går att dra och studsar (rättat i 6),
   kartkapseln (knappen över väntetiden, rättat i 4), Radera min data, rundturen, flygplansläge. Nytt i 9: tryck på en
   liten prick utzoomat, bakåtsvep med ett kort öppet, ett stängt ställe (kortet har "Fel uppgift? Anmäl"), en rapport
   som syns direkt i listan.
2. När kartan fungerar i 6: Mapbox → Tokens → Default public token → **Refresh** (den gamla, `…Pxmzf6pY69jIwHwdxsFzzg`,
   ligger kvar i git-historiken och är obegränsad).
3. Xcode Cloud (arbetsflödet Default bygger vid varje push till `main`): lägg `VITE_MAPBOX_TOKEN` = token "Qbar app"
   som **Secret** under Environment, annars stoppar `ios/App/ci_scripts/ci_post_clone.sh` bygget. Eller stäng av flödet.
4. Fyll i App Store Connect med avsnitten nedan (texter, bilder ur `store/screenshots/`, integritet, åldersgräns 18+ och
   användargenererat innehåll Ja, anteckningar till granskaren), välj bygget och skicka in. Pris och tillgänglighet:
   avmarkera **Tillgänglig på Mac**.
5. Valfritt före lansering: kraschrapportering (inget finns; kräver ett konto, t.ex. Sentry), backuper (Supabase-
   gratisplanen har inga; Pro har dagliga).

Kan vänta till 1.1: App Attest för rapporter, tak per ställe och kväll, status i ord på kartans ikoner (färg ensam).

## Bygga och ladda upp

Från datorn, utan Xcode-fönstret (så laddades bygge 1–5 upp). `.env` måste finnas (mall: `.env.example`).
1. Höj `CURRENT_PROJECT_VERSION` (fyra ställen i `ios/App/App.xcodeproj/project.pbxproj`: appen och QbarWidgets,
   Debug och Release): App Store Connect nekar ett byggnummer som redan finns.
2. `npm run build && npx cap sync ios`
3. `xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS'
   -archivePath /tmp/qbar/Qbar.xcarchive archive CODE_SIGNING_ALLOWED=NO` (osignerat: teamet har inga enheter
   registrerade, så Xcode kan inte göra en utvecklingsprofil; signeringen görs i nästa steg)
4. `xcodebuild -exportArchive -archivePath /tmp/qbar/Qbar.xcarchive -exportPath /tmp/qbar/upload
   -allowProvisioningUpdates -exportOptionsPlist <plist>` med `method` = `app-store-connect`, `teamID` = `MMV92X5HDJ`,
   `signingStyle` = `automatic`, `destination` = `upload`. Ger "Upload succeeded"; Apple behandlar bygget på 5–30 min.
5. När bygget syns i TestFlight och finns i gruppen **Qbar Beta**: höj spärren i Supabase SQL Editor, så att äldre
   byggen (från 13) visar "Ny version av Qbar":
   `insert into app_secrets (key, value) values ('min_ios_build', '<nya numret>') on conflict (key) do update set value = excluded.value;`

## Butikstexter (svenska)

**Namn** (högst 30 tecken): `Qbar: Köer i Stockholm`

**Underrubrik** (högst 30): `Se kön innan du går dit`

**Kampanjtext** (högst 170):
Hur lång är kön? Qbar visar vad andra besökare rapporterat de senaste 45 minuterna på över 280 barer, pubar och klubbar i Stockholm. Gratis, utan konto.

**Beskrivning:**
```
Qbar visar hur lång kön är på barer, pubar och nattklubbar i Stockholm, enligt rapporter från folk som står i dem.

Två tryck räcker: välj stället och hur många som står framför dig. När tre personer rapporterat samma kö räknar Qbar om det till en uppskattad väntetid. Innan dess ser du vad som rapporterats.

• Karta och lista över fler än 280 ställen i Stockholm
• Rapporter från de senaste 45 minuterna, med hur gamla de är
• Uppskattad väntetid när tre personer är överens
• "Bäst nu": där du troligen kommer in snabbast, räknat med promenaden dit
• Flöde med de senaste rapporterna i stan
• Stängningstider där de är kända
• Vägbeskrivning till fots

Bra att veta: köerna är uppskattningar från andra besökare och kan vara fel. Qbar lovar inte insläpp eller väntetid; vakten bestämmer alltid. Öppettider kommer från OpenStreetMap och ställenas egna sidor. Kvällar med få rapporter säger appen det.

Inga konton, ingen reklam. Din exakta position lämnar aldrig telefonen; med en rapport sparas bara om du var vid stället. Allt du skickat kan raderas under Profil.

Qbar är för dig som fyllt 18 år.
```

**Nyckelord** (högst 100, inga mellanslag):
`kö,krog,bar,nattklubb,klubb,utgång,nattliv,uteliv,stureplan,södermalm,väntetid,insläpp,fest,pub`

**Support-URL:** `https://qbar-app.vercel.app/support.html` (vanliga frågor och kontaktadressen qbar.info1@gmail.com)

**Marknadsförings-URL:** `https://qbar-app.vercel.app`

**Integritetspolicy-URL:** `https://qbar-app.vercel.app/integritet.html`

**Kategori:** Mat och dryck (primär), Livsstil (sekundär). Inte Navigering: vägen öppnas i Google Maps

**Copyright:** `2026 Fais Useng`

## Skärmbilder

`store/screenshots/` innehåller fem bilder i 1320×2868 (6,9 tum, det format App Store kräver; mindre storlekar skalas
från dem): karta, lista, rapportsteget ("Hur många står framför dig?"), Live, Rapportera. `npm run build && node scripts/screenshots.mjs` tar dem ur
appens testdata (fredag 23:00, utan servern), med testdatans 17 ställen omdöpta till påhittade namn (en butiksbild får
inte visa påhittade köer på riktiga krogar) och etiketten "Exempeldata" på varje bild. Ta om dem när utseendet ändras.

## Åldersgräns

Svara i frågeformuläret:
- Alkohol, tobak eller droger, referenser: **Ofta/intensivt** (appen handlar om barer och nattklubbar)
- Allt annat: **Nej/Ingen**
- Obegränsad webbåtkomst: **Nej** (externa länkar öppnas i Safari eller Google Maps, inte i appen)
- Användargenererat innehåll: **Ja**. Kö-rapporterna är antal och tid; "Från stället" är ställets egen fri text (bara
  ställen med avtal, inloggade på krog.html). Allt går att anmäla i appen ("Fel uppgift? Anmäl" i ställets kort, e-post till
  qbar.info1@gmail.com), och falska rapporter tas bort för hand

Välj sedan manuellt **18+**: villkoren i `integritet.html` säger att Qbar är för den som fyllt 18.

## Appens integritet (App Privacy)

Ingen spårning (Tracking: **Nej**). Det finns inga konton, men rapporterna bär ett beständigt slumpat id per
installation, och Apple räknar data med ett beständigt id som kopplad till användaren.

| Datatyp | Insamlas | Syfte | Kopplad till dig | Spårning |
|---|---|---|---|---|
| Användarinnehåll → Övrigt användarinnehåll (kö-rapporter: antal, tid, ställe; "Jag ska dit": ställe, ankomsttid) | Ja | Appens funktion | Ja | Nej |
| Identifierare → Användar-id (slumpat id per installation, nyckeln till Radera min data) | Ja | Appens funktion | Ja | Nej |
| Plats → Ungefärlig plats (om du var inom 300 m från stället när du rapporterade, ja/nej; med Köfrågor på även kömätningen: ställe och minuter vid stället, utan id) | Ja | Appens funktion | Ja | Nej |
| Övrig data → Övriga datatyper (kön, frivilligt valt under Profil; skickas med "Jag är inne" och raderas efter en timme) | Ja | Appens funktion | Ja | Nej |
| Användningsdata → Produktinteraktion (Mapbox räknar kartladdningar) | Ja | Analys (tredje part) | Nej | Nej |
| Identifierare → Enhets-id (Mapbox: slumpat id i kartans kartladdningshändelser, för Mapbox fakturering) | Ja | Analys (tredje part) | Nej | Nej |

Exakt position skickas aldrig.

## Innehållsrättigheter

"Innehåller appen innehåll från tredje part?" **Ja**: kartor från Mapbox och ställen från OpenStreetMap (ODbL).
Båda krediteras i kartan (© Mapbox © OpenStreetMap) och OpenStreetMap även under Profil → Källor.

## Exportregler för kryptering

Redan besvarat i appen (`ITSAppUsesNonExemptEncryption = false` i `Info.plist`): bara HTTPS, ingen egen kryptering.
Frågan kommer inte upp.

## Inloggning för granskning

Ingen inloggning krävs. Lämna "Logga in krävs" avmarkerat.

## Anteckningar till granskaren (engelska)

```
Qbar shows user-submitted queue reports (up to 45 minutes old) for over 280 bars and nightclubs in Stockholm,
Sweden. Wait times are estimates and are only shown in minutes when three people agree. No account and no login.

Outside Stockholm nightlife hours (Thu-Sat 22-03) there are usually no reports. To see the app with sample data
without sending anything: tap the profile button (top right on the map) > "Så funkar Qbar". This runs a short tour
on sample data, clearly labelled "Exempel".

Native features:
- Location (when in use): walking distance and time to each venue, and whether you are at the venue you report.
  The exact position never leaves the device; only a yes/no "at venue" flag is stored with a report.
- Local notifications: after you report a queue you are standing in, the app reminds you after 5 minutes to update
  how many people are ahead of you. This needs a real report, so it does not appear in the tour.
- Background location, opt-in only (Profil > Köfrågor, off by default): on Friday and Saturday 21-03 the app notices
  when you have walked to a venue and then stand nearly still within 40 m of its entrance for 5 minutes, and asks with
  a local notification how long the queue is (at most twice per night); the answer is sent as a normal report. The
  app then measures the queue until you go in or leave (at most 60 minutes) and sends only a random per-queue id, the
  candidate venue(s), minutes and the outcome (in / left): no user id and no position. Motion & Fitness (steps, air
  pressure) and the venue's Bluetooth beacon, if it has one, are used on the device only to tell walking from standing
  and queue from inside. iOS region monitoring of the 15 nearest venues wakes the app; GPS starts only inside that
  window. No position or route is stored or sent. Outside Friday and Saturday 21-03 the feature does nothing, by design.
  App Attest is used to reject fake measurements.
- Live Activity: while you are in a queue you reported, the lock screen shows the venue, the queue and a timer, with
  "Inne" (I'm in) and "Gav upp" (gave up) buttons that open the app.

Delete my data: Profil > Radera min data removes all reports and data tied to the device's random id.
Wrong or abusive information: every venue with reports has "Fel uppgift? Anmäl" (report a problem), which emails us;
false reports are removed by hand.
Support: qbar.info1@gmail.com
```

## Kända risker vid granskningen

- **Regel 4.2 (minsta funktionalitet):** Apple nekar ibland appar som mest är en webbsida i ett skal. Qbar har inbyggd
  plats och lokala påminnelser och fungerar utan inloggning, men risken finns. Nekas den: svara att appen använder
  platstjänster och lokala notiser och är byggd för att användas i kön, på plats.
- **Regel 2.5.4 och 5.1.1 (bakgrundsplats):** Köfrågor använder plats "Alltid", `UIBackgroundModes` `location` och
  Rörelse och träning. Kömätningen skickas också utan att användaren svarar, men bara efter påslag i Profil och utan id
  eller position. Förklaras i platstexten, rörelsetexten, integritetssidan och anteckningarna ovan. Nekas den: svara
  med det, eller ta bort `location` ur `UIBackgroundModes` och stäng av raden i Profil.
- **Före inskick:** slå på App Attest och Associated Domains för `se.qbar.app` i Apple Developer, skapa
  `se.qbar.app.QbarWidgets` om automatisk signering inte gör det, och kontrollera att
  `https://qbar-app.vercel.app/.well-known/apple-app-site-association` svarar utan omdirigering.
- **Tomma vyer:** granskas appen en vardag förmiddag finns inga rapporter. Därför rundturen i anteckningarna ovan.
