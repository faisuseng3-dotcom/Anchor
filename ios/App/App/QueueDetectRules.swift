import CoreLocation
import Foundation

// Kömätningens regler utan iOS-tillstånd (docs/KOMATNING.md, avsnitt 1). Används av QueueDetect.swift och kontrolleras
// av ios/RulesCheck (scripts/check-ios-rules.sh).
enum QueueDetectRules {
    static let nearMeters = 40.0      // högst så långt från dörren (efter GPS:ens osäkerhet, högst 30 m)
    static let stillMeters = 20.0     // "nästan stilla": inom så många meter från första punkten
    static let stillSeconds: TimeInterval = 5 * 60
    static let maxAccuracy = 50.0     // sämre punkter räknas inte som position
    static let walkSteps = 80         // "kom gående": steg under 15 min före första stilla punkten
    static let walkSeconds: TimeInterval = 15 * 60
    static let walkMeters = 50.0      // utan stegräknare: någon tidigare punkt så långt bort
    static let excludeMeters = 15.0   // hållplats/taxi
    static let regularNights = 2      // stamställe: mätningar där så många tidigare kvällar inom 5 veckor
    static let regularSpan: TimeInterval = 35 * 24 * 3600
    static let maxAsks = 2            // frågor per kväll (köfrågan och "Är kön kvar?")
    static let maxCandidates = 3
    static let leftMeters = 80.0      // utfall left
    static let maxDwell: TimeInterval = 60 * 60 // utfall unknown
    static let jumpAccuracy = 35.0    // utfall in: osäkerheten hoppar över detta …
    static let queueAccuracy = 20.0   // … när köns median var högst detta
    static let altitudeMeters = 3.0   // utfall in: höjden ändras så mycket …
    static let altitudeSeconds: TimeInterval = 60 // … inom så kort tid (en trappa; vädret ändrar trycket långsamt)
    static let passSeconds: TimeInterval = 2 * 60 // "går förbi": inte stilla så länge

    static let stockholm: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Europe/Stockholm")!
        return c
    }()

    // Fredag och lördag 21–03: kvällen som börjar fredag eller lördag, till 03 natten efter.
    static func inWindow(_ date: Date) -> Bool {
        let c = stockholm.dateComponents([.weekday, .hour], from: date)
        guard let day = c.weekday, let hour = c.hour else { return false }
        if hour >= 21 { return day == 6 || day == 7 } // fredag, lördag (söndag = 1)
        if hour < 3 { return day == 7 || day == 1 }   // natten till lördag, söndag
        return false
    }

    // En kväll räknas från 12 till 12, så 01:00 hör till kvällen innan.
    static func nightKey(_ date: Date) -> String {
        let c = stockholm.dateComponents([.year, .month, .day], from: date.addingTimeInterval(-12 * 3600))
        return "\(c.year!)-\(c.month!)-\(c.day!)"
    }

    // Ställen vars dörr är inom 40 m (+ osäkerheten, högst 30 m), närmast först, högst 3.
    static func candidates(_ fix: CLLocation, _ venues: [QueueVenue]) -> [QueueVenue] {
        let slack = min(max(fix.horizontalAccuracy, 0), 30)
        return venues
            .map { ($0, fix.distance(from: $0.door)) }
            .filter { $0.1 - slack <= nearMeters }
            .sorted { $0.1 < $1.1 }
            .prefix(maxCandidates).map(\.0)
    }

    // Steg om stegräknaren finns (nil utan rörelsebehörighet), annars hur långt bort en tidigare punkt låg.
    static func cameWalking(steps: Int?, walkedMeters: Double) -> Bool {
        if let s = steps { return s >= walkSteps }
        return walkedMeters >= walkMeters
    }

    // En undantagspunkt ≤15 m från den stilla punkten och närmare än dörren: man väntar på bussen, inte i kön.
    static func excluded(_ still: CLLocation, door: CLLocation, points: [CLLocation]) -> Bool {
        let toDoor = still.distance(from: door)
        return points.contains { let d = still.distance(from: $0); return d <= excludeMeters && d < toDoor }
    }

    // Startade mätningar på stället 2 tidigare kvällar inom 5 veckor: personal, inte kö.
    static func regular(_ starts: [Date], now: Date) -> Bool {
        let tonight = nightKey(now)
        let nights = Set(starts.filter { now.timeIntervalSince($0) < regularSpan }.map(nightKey)).subtracting([tonight])
        return nights.count >= regularNights
    }

    // Frågor hittills i kväll, ur qd_asks ({ night, n }).
    static func asksTonight(_ stored: [String: Any]?, now: Date) -> Int {
        guard stored?["night"] as? String == nightKey(now) else { return 0 }
        return stored?["n"] as? Int ?? 0
    }

    // "Är kön kvar?": telefonen gick vidare från en punkt inom 2 min, och punkten låg vid ett ställe att fråga om.
    static func passed(_ anchor: CLLocation, until: Date, venues: [QueueVenue], check: Set<String>) -> QueueVenue? {
        guard until.timeIntervalSince(anchor.timestamp) < passSeconds else { return nil }
        return candidates(anchor, venues.filter { check.contains($0.id) }).first
    }

    static func median(_ xs: [Double]) -> Double {
        let s = xs.sorted()
        return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
    }
}

struct QueueVenue {
    let id: String
    let name: String
    let location: CLLocation
    let door: CLLocation // dörren om krogen angett den, annars ställets punkt
}

// Står telefonen nästan stilla (≤20 m) i 5 min? Punkterna hålls bara i minnet under en mätning (högst 15 min) för
// "kom gående" utan stegräknare; ingen rutt sparas.
struct StillTracker {
    private(set) var anchor: CLLocation?
    private(set) var last = Date.distantPast
    private(set) var walked = 0.0 // längsta avstånd från ankaret till en tidigare punkt i mätningen
    private var earlier: [CLLocation] = []

    var still: Bool { anchor.map { last.timeIntervalSince($0.timestamp) >= QueueDetectRules.stillSeconds } ?? false }

    // Ger det förra ankaret och dess sista tid när telefonen gick vidare från det.
    mutating func add(_ fix: CLLocation) -> (anchor: CLLocation, until: Date)? {
        guard fix.horizontalAccuracy >= 0, fix.horizontalAccuracy <= QueueDetectRules.maxAccuracy else { return nil }
        defer { earlier.append(fix) }
        if let a = anchor, fix.distance(from: a) <= QueueDetectRules.stillMeters { last = fix.timestamp; return nil }
        let left = anchor.map { ($0, last) }
        anchor = fix
        last = fix.timestamp
        walked = earlier.map { $0.distance(from: fix) }.max() ?? 0
        return left
    }
}

struct DwellEnd: Equatable {
    let outcome: String // in, left, unknown
    let stillMin: Int
}

// En pågående kömätning: slutar bara på signalerna (in/left/unknown), inte för att kön rör sig framåt. I minnet.
struct QueueDwell {
    let id: String
    let candidates: [QueueVenue]
    let start: Date // första stilla punkten
    var door: CLLocation // byts mot det valda ställets dörr när användaren svarat
    private var lastNear: Date
    private var accuracies: [Double] = []
    private var wide = 0 // punkter i rad med osäkerhet över 35 m
    private var heights: [(at: Date, m: Double)] = [] // höjden senaste 60 s

    init(id: String, candidates: [QueueVenue], start: Date) {
        self.id = id
        self.candidates = candidates
        self.start = start
        door = candidates[0].door
        lastNear = start
    }

    mutating func add(_ fix: CLLocation) -> DwellEnd? {
        if fix.timestamp.timeIntervalSince(start) >= QueueDetectRules.maxDwell { return end("unknown", at: fix.timestamp) }
        let acc = fix.horizontalAccuracy
        guard acc >= 0 else { return nil }
        // Inomhus blir GPS:en plötsligt osäker: två punkter i rad, och kön hade bra mottagning.
        if acc > QueueDetectRules.jumpAccuracy {
            wide += 1
            if wide >= 2, accuracies.count >= 3, QueueDetectRules.median(accuracies) <= QueueDetectRules.queueAccuracy {
                return end("in", at: fix.timestamp)
            }
        } else {
            wide = 0
            accuracies.append(acc)
        }
        guard acc <= QueueDetectRules.maxAccuracy else { return nil }
        let d = fix.distance(from: door)
        if d - min(acc, 30) <= QueueDetectRules.nearMeters { lastNear = fix.timestamp }
        return d > QueueDetectRules.leftMeters ? end("left", at: fix.timestamp) : nil
    }

    // Lufttrycket (CMAltimeter, meter sedan starten): jämförs med värdena senaste 60 s, inte med starten.
    mutating func altitude(_ meters: Double, at: Date) -> DwellEnd? {
        heights = heights.filter { at.timeIntervalSince($0.at) <= QueueDetectRules.altitudeSeconds } + [(at, meters)]
        return heights.contains { abs(meters - $0.m) >= QueueDetectRules.altitudeMeters } ? end("in", at: at) : nil
    }

    // left räknas till sista punkten inom 40 m; unknown är alltid 60 min.
    func end(_ outcome: String, at: Date) -> DwellEnd {
        let until = outcome == "left" ? lastNear : min(at, start.addingTimeInterval(QueueDetectRules.maxDwell))
        return DwellEnd(outcome: outcome, stillMin: Int(until.timeIntervalSince(start) / 60))
    }
}
