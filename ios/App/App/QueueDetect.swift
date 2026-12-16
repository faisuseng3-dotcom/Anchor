import Capacitor
import CoreLocation
import CoreMotion
import UIKit
import UserNotifications

// Kömätningen (docs/KOMATNING.md, avsnitt 1). Bara när användaren slagit på köfrågor i Profil och gett platsen "Alltid".
// iOS bevakar de 15 närmaste ställena (områden på 100 m, nästan gratis för batteriet) och väcker appen när man går in i
// ett; först då, och bara fredag–lördag 21–03, slås GPS:en på, i högst 15 min. Står telefonen still vid en dörr i 5 min
// (och kom gående, inte stamställe, inte hållplats) startar en mätning med slumpat id: dwell_start direkt, svaret och
// slutet (in/left/unknown) sedan. Ingen position lämnar telefonen. Allt till servern går via qd_outbox.
final class QueueDetector: NSObject, CLLocationManagerDelegate {
    static let shared = QueueDetector()
    private static let askId = "2" // 1 är kö-påminnelsen (QS_REMINDER_ID)
    private static let checkId = "3"
    private static let maxMeasure: TimeInterval = 15 * 60
    private static let outboxAge: TimeInterval = 6 * 3600
    private static let venueRegions = 15 // iOS bevakar högst 20 områden; resten är till krogarnas sändare
    private static let maxBeacons = 5

    private let manager = CLLocationManager()
    private let pedometer = CMPedometer()
    private let altimeter = CMAltimeter()
    private let defaults = UserDefaults.standard
    private var venues: [QueueVenue] = []
    private var exclude: [CLLocation] = []
    private var beacons: [[String: Any]] = [] // { venueId, uuid, major, minor }, redan kontrollerade
    private var tracker = StillTracker()
    private var measuringUntil: Date?
    private var deciding = false // väntar på stegräknaren
    private var check: Set<String> = [] // venues_to_check(), hämtas vid varje nytt område
    private var dwell: QueueDwell?
    private var beaconVenue: [String: String] = [:] // områdets id → ställe
    private var flushing = false
    var onAuthorization: (() -> Void)?

    private override init() {
        super.init()
        venues = Self.decode(defaults.array(forKey: "qd_venues"))
        exclude = Self.points(defaults.array(forKey: "qd_exclude"))
        beacons = Self.beaconList(defaults.array(forKey: "qd_beacons"))
        manager.delegate = self
    }

    var enabled: Bool { defaults.bool(forKey: "qd_enabled") }
    var authorization: CLAuthorizationStatus { manager.authorizationStatus }
    var motion: String {
        switch CMPedometer.authorizationStatus() {
        case .authorized: return "granted"
        case .denied, .restricted: return "denied"
        default: return "unknown"
        }
    }

    // Vid varje start, också när iOS väcker appen i bakgrunden för ett område.
    func resume() {
        flush()
        if enabled && authorization == .authorizedAlways { start() }
    }

    func requestAlways() { manager.requestAlwaysAuthorization() }

    func enable(venues list: [Any], exclude ex: [Any], beacons bs: [Any]) {
        venues = Self.decode(list)
        exclude = Self.points(ex)
        beacons = Self.beaconList(bs)
        defaults.set(venues.map(Self.encode), forKey: "qd_venues")
        defaults.set(exclude.map { [$0.coordinate.latitude, $0.coordinate.longitude] }, forKey: "qd_exclude")
        defaults.set(beacons, forKey: "qd_beacons")
        defaults.set(true, forKey: "qd_enabled")
        // Rörelsebehörigheten frågas nu när appen är öppen; i bakgrunden går det inte. Utan den gäller GPS-regeln.
        if CMPedometer.isStepCountingAvailable(), CMPedometer.authorizationStatus() == .notDetermined {
            pedometer.queryPedometerData(from: Date().addingTimeInterval(-60), to: Date()) { _, _ in }
        }
        resume()
    }

    // Av, och allt kömätningen sparat i telefonen bort (också Radera min data).
    func disable() {
        defaults.dictionaryRepresentation().keys.filter { $0.hasPrefix("qd_") }.forEach { defaults.removeObject(forKey: $0) }
        venues = []
        exclude = []
        beacons = []
        check = []
        stopAll()
        manager.stopMonitoringSignificantLocationChanges()
        manager.monitoredRegions.forEach { manager.stopMonitoring(for: $0) }
    }

    // Supabase-adressen och den publika nyckeln, från JS: kömätningen skickas också när webbvyn inte körs.
    func setApi(url: String, key: String) { defaults.set(["url": url, "key": key], forKey: "qd_api") }

    // Har du redan rapporterat stället i kväll frågar och mäter vi inte där.
    func skip(venueId: String) {
        let list = asked() + [venueId]
        defaults.set(QueueDetectRules.nightKey(Date()), forKey: "qd_night")
        defaults.set(list, forKey: "qd_asked")
    }

    // Svaret på frågan. Kan komma både från JS och från notisknappen (QueueNotificationRelay); servern tål båda.
    func answer(dwellId: String, venueId: String?, kind: String) {
        if kind == "no" {
            if dwell?.id == dwellId { stopAll() }
            return send("dwell_cancel", ["p_id": dwellId])
        }
        guard let v = venueId else { return }
        // Valt bland grannarna: avståndet räknas från det ställets dörr.
        if dwell?.id == dwellId, let c = dwell?.candidates.first(where: { $0.id == v }) { dwell?.door = c.door }
        send("dwell_answer", ["p_id": dwellId, "p_venue": v, "p_guest": kind == "guest"])
    }

    // "Jag är inne" i appen.
    func entered(venueId: String) {
        guard let d = dwell, d.candidates.contains(where: { $0.id == venueId }) else { return }
        finish(d.end("in", at: Date()))
    }

    private func asked() -> [String] {
        guard defaults.string(forKey: "qd_night") == QueueDetectRules.nightKey(Date()) else { return [] }
        return defaults.stringArray(forKey: "qd_asked") ?? []
    }

    private func start() {
        manager.startMonitoringSignificantLocationChanges() // byter de bevakade ställena när du flyttat dig en bit
        // Sändarna bevakas bara under en mätning; den försvann om appen startades om.
        if dwell == nil { manager.monitoredRegions.filter { $0 is CLBeaconRegion }.forEach { manager.stopMonitoring(for: $0) } }
        if let loc = manager.location { arrived(loc) } else { manager.requestLocation() } // svaret: didUpdateLocations
    }

    // En ny position utan mätning: redan inne i ett område ger ingen "in"-händelse, så mät direkt.
    private func arrived(_ loc: CLLocation) {
        if venues.contains(where: { loc.distance(from: $0.location) <= 100 }) { beginMeasuring() }
        watchNearest(loc)
    }

    private func watchNearest(_ loc: CLLocation) {
        let nearest = venues.sorted { loc.distance(from: $0.location) < loc.distance(from: $1.location) }.prefix(Self.venueRegions)
        let current = manager.monitoredRegions.filter { $0 is CLCircularRegion }
        guard Set(nearest.map(\.id)) != Set(current.map(\.identifier)) else { return }
        current.forEach { manager.stopMonitoring(for: $0) }
        for v in nearest {
            let r = CLCircularRegion(center: v.location.coordinate, radius: 100, identifier: v.id)
            r.notifyOnExit = false
            manager.startMonitoring(for: r)
        }
    }

    private func beginMeasuring() {
        let now = Date()
        guard enabled, measuringUntil == nil, dwell == nil, QueueDetectRules.inWindow(now) else { return }
        measuringUntil = now.addingTimeInterval(Self.maxMeasure)
        tracker = StillTracker()
        deciding = false
        fetchChecks()
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
    }

    // GPS, lufttryck och sändare av; mätningen glöms.
    private func stopAll() {
        measuringUntil = nil
        deciding = false
        dwell = nil
        altimeter.stopRelativeAltitudeUpdates()
        manager.monitoredRegions.filter { $0 is CLBeaconRegion }.forEach { manager.stopMonitoring(for: $0) }
        beaconVenue = [:]
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }

    // Telefonen har stått still i 5 min. Närmaste dörren avgör; frågat, stamställe eller hållplats där: ingenting.
    private func decide(_ anchor: CLLocation, _ fix: CLLocation) {
        let now = Date()
        let done = asked()
        let starts = regularStarts()
        let skipped = { (v: QueueVenue) in done.contains(v.id) || QueueDetectRules.regular(starts[v.id] ?? [], now: now) }
        let all = QueueDetectRules.candidates(fix, venues)
        guard let first = all.first else { return }
        guard !skipped(first), !QueueDetectRules.excluded(anchor, door: first.door, points: exclude) else { return stopAll() }
        let cands = all.filter { !skipped($0) }
        let walked = tracker.walked
        deciding = true
        steps(before: anchor.timestamp) { steps in
            guard self.deciding else { return } // avstängt under tiden
            self.deciding = false
            guard QueueDetectRules.cameWalking(steps: steps, walkedMeters: walked) else { return self.stopAll() }
            self.startDwell(cands, anchor: anchor)
        }
    }

    // Steg under 15 min före första stilla punkten; nil utan rörelsebehörighet (då gäller GPS-regeln).
    private func steps(before t: Date, _ done: @escaping (Int?) -> Void) {
        guard CMPedometer.isStepCountingAvailable(), CMPedometer.authorizationStatus() == .authorized else { return done(nil) }
        pedometer.queryPedometerData(from: t.addingTimeInterval(-QueueDetectRules.walkSeconds), to: t) { data, err in
            DispatchQueue.main.async { done(err == nil ? data?.numberOfSteps.intValue : nil) }
        }
    }

    private func startDwell(_ cands: [QueueVenue], anchor: CLLocation) {
        let now = Date()
        let id = UUID().uuidString.lowercased()
        measuringUntil = nil
        dwell = QueueDwell(id: id, candidates: cands, start: anchor.timestamp)
        let waited = min(max(Int(now.timeIntervalSince(anchor.timestamp) / 60), 5), 30)
        send("dwell_start", ["p_id": id, "p_venues": cands.map(\.id), "p_waited_min": waited])
        cands.forEach { skip(venueId: $0.id) }
        rememberStart(cands[0].id, now)
        if takeAsk() { ask(cands, dwellId: id) }
        // Batteri: kön rör sig långsamt, 10 m och var 5:e meter räcker.
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 5
        if CMAltimeter.isRelativeAltitudeAvailable(), CMAltimeter.authorizationStatus() == .authorized {
            altimeter.startRelativeAltitudeUpdates(to: .main) { [weak self] data, _ in
                guard let self, let data, let e = self.dwell?.altitude(data.relativeAltitude.doubleValue, at: Date()) else { return }
                self.finish(e)
            }
        }
        watchBeacons(cands)
        // Står telefonen helt still kommer inga punkter; 60 min-gränsen behöver en egen klocka.
        let left = anchor.timestamp.addingTimeInterval(QueueDetectRules.maxDwell).timeIntervalSince(now)
        DispatchQueue.main.asyncAfter(deadline: .now() + max(left, 0)) { [weak self] in
            guard let self, let d = self.dwell, d.id == id else { return }
            self.finish(d.end("unknown", at: Date()))
        }
    }

    // Krogarnas sändare för kandidaterna, närmast först. Bara när man kommer inom hörhåll räknas (inte om den hördes redan).
    private func watchBeacons(_ cands: [QueueVenue]) {
        guard CLLocationManager.isMonitoringAvailable(for: CLBeaconRegion.self) else { return }
        let list = cands.flatMap { c in beacons.filter { $0["venueId"] as? String == c.id } }.prefix(Self.maxBeacons)
        for (i, b) in list.enumerated() {
            guard let uuid = UUID(uuidString: b["uuid"] as? String ?? ""), let major = b["major"] as? Int,
                  let minor = b["minor"] as? Int, let venueId = b["venueId"] as? String else { continue }
            let id = "qd-beacon-\(i)"
            let r = CLBeaconRegion(uuid: uuid, major: CLBeaconMajorValue(major), minor: CLBeaconMinorValue(minor), identifier: id)
            r.notifyOnExit = false
            beaconVenue[id] = venueId
            manager.startMonitoring(for: r)
        }
    }

    private func finish(_ e: DwellEnd) {
        guard let d = dwell else { return }
        send("dwell_end", ["p_id": d.id, "p_still_min": min(max(e.stillMin, 5), 120), "p_outcome": e.outcome])
        stopAll()
    }

    // Stamställen: när mätningar startat per ställe, högst 5 veckor bakåt. Bara i telefonen.
    private func regularStarts() -> [String: [Date]] {
        (defaults.dictionary(forKey: "qd_regular") as? [String: [Double]] ?? [:]).mapValues { $0.map(Date.init(timeIntervalSince1970:)) }
    }

    private func rememberStart(_ venueId: String, _ at: Date) {
        let keep = at.timeIntervalSince1970 - QueueDetectRules.regularSpan
        var all = (defaults.dictionary(forKey: "qd_regular") as? [String: [Double]] ?? [:]).mapValues { $0.filter { $0 > keep } }
        all[venueId, default: []].append(at.timeIntervalSince1970)
        defaults.set(all.filter { !$0.value.isEmpty }, forKey: "qd_regular")
    }

    // Högst 2 frågor per kväll, köfrågan och "Är kön kvar?" tillsammans.
    private func takeAsk() -> Bool {
        let now = Date()
        let n = QueueDetectRules.asksTonight(defaults.dictionary(forKey: "qd_asks"), now: now)
        guard n < QueueDetectRules.maxAsks else { return false }
        defaults.set(["night": QueueDetectRules.nightKey(now), "n": n + 1], forKey: "qd_asks")
        return true
    }

    private func ask(_ cands: [QueueVenue], dwellId: String) {
        if cands.count == 1 {
            let v = cands[0]
            return notify(Self.askId, "Står du i kön på \(v.name)?", "Håll in för att svara hur många som står framför dig.",
                          "QUEUE_ASK", ["venueId": v.id, "dwellId": dwellId, "near": true])
        }
        let category = "QUEUE_PICK:" + cands.map(\.id).joined(separator: ",")
        let actions = cands.map { UNNotificationAction(identifier: "pick-\($0.id)", title: $0.name, options: [.foreground]) }
            + [UNNotificationAction(identifier: "no", title: "Står inte i kö", options: [])]
        let center = UNUserNotificationCenter.current()
        // JS:s kategorier (LocalNotifications) finns redan; vår läggs till och ersätter förra kvällens QUEUE_PICK.
        center.getNotificationCategories { existing in
            let kept = existing.filter { !$0.identifier.hasPrefix("QUEUE_PICK:") }
            center.setNotificationCategories(kept.union([UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [])]))
            DispatchQueue.main.async {
                self.notify(Self.askId, "Står du i kö?", "Håll in och välj stället.", category,
                            ["candidates": cands.map(\.id), "dwellId": dwellId, "near": true])
            }
        }
    }

    private func askCheck(_ v: QueueVenue) {
        guard !asked().contains(v.id), takeAsk() else { return }
        check.remove(v.id)
        notify(Self.checkId, "Är kön kvar på \(v.name)?", "Håll in för att svara hur många som står i kö.",
               "QUEUE_CHECK", ["venueId": v.id, "near": true])
    }

    private func notify(_ id: String, _ title: String, _ body: String, _ category: String, _ extra: [String: Any]) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        c.categoryIdentifier = category
        c.userInfo = ["cap_extra": extra] // LocalNotifications skickar det till JS som notification.extra
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
    }

    private func fetchChecks() {
        post("venues_to_check", [:]) { data, code in
            guard code == 200, let rows = data.flatMap({ try? JSONSerialization.jsonObject(with: $0) }) as? [Any] else { return }
            let ids = rows.compactMap { ($0 as? [String: Any])?["venue_id"] as? String ?? $0 as? String }
            DispatchQueue.main.async { self.check = Set(ids) }
        }
    }

    // MARK: Utkorgen (qd_outbox)

    private func send(_ fn: String, _ body: [String: Any]) {
        let item: [String: Any] = ["id": UUID().uuidString, "fn": fn, "body": body, "at": Date().timeIntervalSince1970]
        defaults.set(outbox() + [item], forKey: "qd_outbox")
        flush()
    }

    private func outbox() -> [[String: Any]] { defaults.array(forKey: "qd_outbox") as? [[String: Any]] ?? [] }

    // En i taget och i ordning (svar och slut efter starten). Utan nät eller vid serverfel ligger den kvar, högst 6 h.
    private func flush() {
        let now = Date().timeIntervalSince1970
        let box = outbox().filter { now - ($0["at"] as? Double ?? 0) < Self.outboxAge }
        defaults.set(box, forKey: "qd_outbox")
        guard !flushing, let item = box.first, let api = defaults.dictionary(forKey: "qd_api"),
              let base = api["url"] as? String, let key = api["key"] as? String else { return }
        flushing = true
        let fn = item["fn"] as? String ?? ""
        let body = item["body"] as? [String: Any] ?? [:]
        // GPS:en är av efter slutet; appen får några sekunder till att skicka.
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask(withName: "qd_outbox") { UIApplication.shared.endBackgroundTask(task) }
        let deliver = { (body: [String: Any]) in
            self.post(fn, body) { _, code in
                DispatchQueue.main.async {
                    self.flushing = false
                    UIApplication.shared.endBackgroundTask(task)
                    // 2xx skickat, 4xx avvisat för gott (ogiltigt, okänt ställe, IP-spärr): bort. Annars nästa gång.
                    guard (200..<500).contains(code) else { return }
                    self.defaults.set(self.outbox().filter { $0["id"] as? String != item["id"] as? String }, forKey: "qd_outbox")
                    self.flush()
                }
            }
        }
        // Token hämtas först vid sändningen, så notisen behöver inte vänta på App Attest.
        guard fn == "dwell_start", body["p_token"] == nil else { return deliver(body) }
        AppAttest.shared.token(base: base, key: key) { token in
            var b = body
            if let token { b["p_token"] = token }
            deliver(b)
        }
    }

    private func post(_ fn: String, _ body: [String: Any], _ done: @escaping (Data?, Int) -> Void) {
        guard let api = defaults.dictionary(forKey: "qd_api"), let base = api["url"] as? String, let key = api["key"] as? String,
              let url = URL(string: base + "/rest/v1/rpc/" + fn) else { return done(nil, 0) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(key, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, res, err in
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            if err != nil || code >= 300 { print("[QueueBar] kömätningen \(fn):", err?.localizedDescription ?? "HTTP \(code)") }
            done(err == nil ? data : nil, err == nil ? code : 0)
        }.resume()
    }

    // MARK: CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        if enabled && m.authorizationStatus != .authorizedAlways { disable() } // "Alltid" togs bort i Inställningar
        onAuthorization?()
    }

    func locationManager(_ m: CLLocationManager, didEnterRegion region: CLRegion) {
        if region is CLBeaconRegion {
            if let v = beaconVenue[region.identifier], let d = dwell, d.candidates.contains(where: { $0.id == v }) {
                finish(d.end("in", at: Date()))
            }
            return
        }
        beginMeasuring()
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fresh = locations.filter { $0.timestamp.timeIntervalSinceNow > -10 } // iOS skickar först en gammal sparad punkt
        if dwell != nil {
            for fix in fresh { if let e = dwell?.add(fix) { return finish(e) } }
            return
        }
        guard let until = measuringUntil else {
            if let loc = locations.last { arrived(loc) } // en "betydande förflyttning"
            return
        }
        guard !deciding else { return }
        for fix in fresh {
            if fix.timestamp > until || !QueueDetectRules.inWindow(fix.timestamp)
                || !venues.contains(where: { fix.distance(from: $0.location) <= 150 }) {
                stopAll()
                watchNearest(fix)
                return
            }
            if let p = tracker.add(fix), let v = QueueDetectRules.passed(p.anchor, until: p.until, venues: venues, check: check) {
                askCheck(v)
            }
            if tracker.still, let anchor = tracker.anchor {
                decide(anchor, fix)
                if deciding || measuringUntil == nil { return }
            }
        }
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        print("[QueueBar] köfrågan:", error.localizedDescription)
    }

    private static func coordinate(_ any: Any?) -> CLLocation? {
        guard let a = any as? [Any], a.count == 2, let lat = (a[0] as? NSNumber)?.doubleValue, let lng = (a[1] as? NSNumber)?.doubleValue,
              CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude: lat, longitude: lng)) else { return nil }
        return CLLocation(latitude: lat, longitude: lng)
    }

    private static func points(_ list: [Any]?) -> [CLLocation] { (list ?? []).compactMap(coordinate) }

    private static func decode(_ list: [Any]?) -> [QueueVenue] {
        (list ?? []).compactMap { item in
            guard let d = item as? [String: Any], let id = d["id"] as? String, !id.isEmpty, let name = d["name"] as? String,
                  let p = coordinate([d["lat"] as Any, d["lng"] as Any]) else { return nil }
            return QueueVenue(id: id, name: name, location: p, door: coordinate(d["door"]) ?? p)
        }
    }

    private static func encode(_ v: QueueVenue) -> [String: Any] {
        ["id": v.id, "name": v.name, "lat": v.location.coordinate.latitude, "lng": v.location.coordinate.longitude,
         "door": [v.door.coordinate.latitude, v.door.coordinate.longitude]]
    }

    private static func beaconList(_ list: [Any]?) -> [[String: Any]] {
        (list ?? []).compactMap { item in
            guard let d = item as? [String: Any], let v = d["venueId"] as? String, let u = d["uuid"] as? String,
                  UUID(uuidString: u) != nil, let major = (d["major"] as? NSNumber)?.intValue,
                  let minor = (d["minor"] as? NSNumber)?.intValue, (0...65535).contains(major), (0...65535).contains(minor) else { return nil }
            return ["venueId": v, "uuid": u, "major": major, "minor": minor]
        }
    }
}

// "Gästlista" och "Står inte i kö" öppnar inte appen, så webbvyn hinner kanske inte svara; telefonen svarar då själv.
// Allt går sedan vidare till LocalNotifications som förut.
final class QueueNotificationRelay: NSObject, NotificationHandlerProtocol {
    private let inner: NotificationHandlerProtocol?

    init(_ inner: NotificationHandlerProtocol?) { self.inner = inner }

    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        inner?.willPresent(notification: notification) ?? []
    }

    func didReceive(response: UNNotificationResponse) {
        let extra = response.notification.request.content.userInfo["cap_extra"] as? [String: Any]
        let kind = response.actionIdentifier
        if let id = extra?["dwellId"] as? String, kind == "guest" || kind == "no" {
            let venueId = extra?["venueId"] as? String
            DispatchQueue.main.async { QueueDetector.shared.answer(dwellId: id, venueId: venueId, kind: kind) }
        }
        inner?.didReceive(response: response)
    }
}

@objc(QueueDetectPlugin)
public class QueueDetectPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "QueueDetectPlugin"
    public let jsName = "QueueDetect"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "answer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "entered", returnType: CAPPluginReturnPromise)
    ]
    private let detector = QueueDetector.shared
    private var relay: QueueNotificationRelay? // routern håller den svagt

    // Registreras efter LocalNotifications, som då redan tagit emot notiserna.
    override public func load() {
        guard let router = bridge?.notificationRouter else { return }
        relay = QueueNotificationRelay(router.localNotificationHandler)
        router.localNotificationHandler = relay
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["enabled": self.detector.enabled, "motion": self.detector.motion]) }
    }

    // venues: [{ id, name, lat, lng, door? }], exclude: [[lat, lng]], beacons: [{ venueId, uuid, major, minor }],
    // api: { url, key }. Ogiltiga poster hoppas över. Svarar { enabled: false } utan "Alltid".
    @objc func enable(_ call: CAPPluginCall) {
        let list = call.getArray("venues") ?? []
        let exclude = call.getArray("exclude") ?? []
        let beacons = call.getArray("beacons") ?? []
        let api = call.getObject("api")
        DispatchQueue.main.async {
            self.whenAlwaysAnswered { always in
                if always {
                    if let url = api?["url"] as? String, let key = api?["key"] as? String { self.detector.setApi(url: url, key: key) }
                    self.detector.enable(venues: list, exclude: exclude, beacons: beacons)
                }
                call.resolve(["enabled": always])
            }
        }
    }

    @objc func disable(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.detector.disable(); call.resolve() }
    }

    @objc func skip(_ call: CAPPluginCall) {
        guard let id = call.getString("venueId") else { return call.reject("venueId saknas") }
        DispatchQueue.main.async { self.detector.skip(venueId: id); call.resolve() }
    }

    // { dwellId, venueId, kind: 'ahead' | 'guest' | 'no' }; venueId behövs inte för 'no'.
    @objc func answer(_ call: CAPPluginCall) {
        guard let raw = call.getString("dwellId"), let uuid = UUID(uuidString: raw) else { return call.reject("dwellId saknas") }
        guard let kind = call.getString("kind"), ["ahead", "guest", "no"].contains(kind) else { return call.reject("kind ogiltig") }
        let venueId = call.getString("venueId").flatMap { $0.isEmpty ? nil : $0 }
        guard kind == "no" || venueId != nil else { return call.reject("venueId saknas") }
        DispatchQueue.main.async {
            self.detector.answer(dwellId: uuid.uuidString.lowercased(), venueId: venueId, kind: kind)
            call.resolve()
        }
    }

    @objc func entered(_ call: CAPPluginCall) {
        guard let id = call.getString("venueId"), !id.isEmpty else { return call.reject("venueId saknas") }
        DispatchQueue.main.async { self.detector.entered(venueId: id); call.resolve() }
    }

    // iOS frågar om "Alltid" högst en gång per app. Svaret är en ändrad behörighet; blir den inte "Alltid" (nej) svarar
    // vi när appen är aktiv igen efter frågan, och visades ingen fråga alls efter 1 s.
    private func whenAlwaysAnswered(_ done: @escaping (Bool) -> Void) {
        let detector = self.detector
        if detector.authorization == .authorizedAlways { return done(true) }
        var answered = false
        var token: NSObjectProtocol?
        let answer = {
            guard !answered else { return }
            answered = true
            if let token { NotificationCenter.default.removeObserver(token) }
            detector.onAuthorization = nil
            done(detector.authorization == .authorizedAlways)
        }
        detector.onAuthorization = { if detector.authorization == .authorizedAlways { answer() } }
        token = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: answer) // behörigheten kan komma strax efter
        }
        detector.requestAlways()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            if UIApplication.shared.applicationState == .active { answer() }
        }
    }
}

// Appens webbvy med de egna pluginen. SceneDelegate använder den i stället för CAPBridgeViewController.
class QbarViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(QueueDetectPlugin())
        bridge?.registerPluginInstance(LiveQueuePlugin())
    }
}
