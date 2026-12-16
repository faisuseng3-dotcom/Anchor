import CoreLocation
import Foundation

// Kontroll av QueueDetectRules.swift utan simulator: scripts/check-ios-rules.sh kompilerar med -Onone så att assert körs.

let t0 = Date(timeIntervalSince1970: 1_797_627_600) // fredag 2026-12-18 22:00 i Stockholm
let base = CLLocationCoordinate2D(latitude: 59.3340, longitude: 18.0630)

// Punkt `north`/`east` meter från base, `sec` sekunder efter t0.
func fix(_ north: Double, _ east: Double = 0, sec: Double, acc: Double = 8) -> CLLocation {
    let lat = base.latitude + north / 111_320
    let lng = base.longitude + east / (111_320 * cos(base.latitude * .pi / 180))
    return CLLocation(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng), altitude: 0,
                      horizontalAccuracy: acc, verticalAccuracy: -1, timestamp: t0.addingTimeInterval(sec))
}

func venue(_ id: String, _ north: Double, _ east: Double = 0) -> QueueVenue {
    let p = fix(north, east, sec: 0)
    return QueueVenue(id: id, name: id, location: p, door: p)
}

assert(QueueDetectRules.inWindow(t0))
assert(!QueueDetectRules.inWindow(t0.addingTimeInterval(-24 * 3600))) // torsdag

// Kom gående: steg, och GPS när stegräknaren saknas.
assert(QueueDetectRules.cameWalking(steps: 120, walkedMeters: 0))
assert(!QueueDetectRules.cameWalking(steps: 30, walkedMeters: 300)) // stegen avgör när de finns

var walk = StillTracker()
for s in stride(from: 0.0, through: 100, by: 10) { _ = walk.add(fix(100 - s, sec: s)) } // går 100 m mot dörren
for s in stride(from: 110.0, through: 420, by: 10) { _ = walk.add(fix(2, sec: s)) }    // står still
assert(walk.still)
assert(QueueDetectRules.cameWalking(steps: nil, walkedMeters: walk.walked))

// Satt redan där: aldrig mer än några meter från platsen.
var sitting = StillTracker()
for s in stride(from: 0.0, through: 600, by: 10) { _ = sitting.add(fix(s.truncatingRemainder(dividingBy: 20) / 4, sec: s)) }
assert(sitting.still)
assert(!QueueDetectRules.cameWalking(steps: nil, walkedMeters: sitting.walked))
assert(!QueueDetectRules.cameWalking(steps: 12, walkedMeters: sitting.walked))

// Stamställe: 2 tidigare kvällar inom 5 veckor.
let week: TimeInterval = 7 * 24 * 3600
assert(!QueueDetectRules.regular([t0.addingTimeInterval(-week)], now: t0))
assert(QueueDetectRules.regular([t0.addingTimeInterval(-week), t0.addingTimeInterval(-2 * week)], now: t0))
assert(!QueueDetectRules.regular([t0.addingTimeInterval(-week), t0.addingTimeInterval(-600)], now: t0)) // i kväll räknas inte
assert(!QueueDetectRules.regular([t0.addingTimeInterval(-week), t0.addingTimeInterval(-6 * week)], now: t0)) // för gammal

// Hållplats: undantagspunkt 5 m från den stilla punkten, dörren 30 m bort.
let stop = fix(5, sec: 0)
assert(QueueDetectRules.excluded(fix(0, sec: 0), door: fix(30, sec: 0), points: [stop]))
assert(!QueueDetectRules.excluded(fix(0, sec: 0), door: fix(3, sec: 0), points: [stop])) // dörren närmare
assert(!QueueDetectRules.excluded(fix(0, sec: 0), door: fix(30, sec: 0), points: [fix(25, sec: 0)]))

// Högst 2 frågor per kväll; nästa kväll börjar om.
let night = QueueDetectRules.nightKey(t0)
assert(QueueDetectRules.asksTonight(nil, now: t0) < QueueDetectRules.maxAsks)
assert(QueueDetectRules.asksTonight(["night": night, "n": 1], now: t0) < QueueDetectRules.maxAsks)
assert(QueueDetectRules.asksTonight(["night": night, "n": 2], now: t0) >= QueueDetectRules.maxAsks)
assert(QueueDetectRules.asksTonight(["night": night, "n": 2], now: t0.addingTimeInterval(week)) == 0)

// Kandidater: en ensam krog, och tre grannar av fyra, närmast först.
assert(QueueDetectRules.candidates(fix(0, sec: 0), [venue("a", 20), venue("far", 200)]).map(\.id) == ["a"])
let four = [venue("d", 0, 35), venue("b", 15), venue("c", -25), venue("e", 60)]
assert(QueueDetectRules.candidates(fix(0, sec: 0), four).map(\.id) == ["b", "c", "d"])
assert(QueueDetectRules.candidates(fix(0, sec: 0, acc: 30), [venue("x", 65)]).map(\.id) == ["x"]) // osäkerheten räknas

// Utfall in: lufttrycket, och osäkerheten som hoppar.
let door = venue("a", 20)
var dwell = QueueDwell(id: "d1", candidates: [door], start: t0)
var drift = QueueDwell(id: "d0", candidates: [door], start: t0)
for i in 0...20 { assert(drift.altitude(Double(i) * 0.15, at: t0.addingTimeInterval(300 + Double(i) * 60)) == nil) } // 3 m på 20 min: vädret
assert(dwell.altitude(0.2, at: t0.addingTimeInterval(700)) == nil)
assert(dwell.altitude(-2.8, at: t0.addingTimeInterval(720)) == DwellEnd(outcome: "in", stillMin: 12)) // 3 m på 20 s: trappa
for s in stride(from: 300.0, through: 600, by: 60) { assert(dwell.add(fix(2, sec: s, acc: 10)) == nil) }
assert(dwell.add(fix(2, sec: 660, acc: 65)) == nil)
assert(dwell.add(fix(2, sec: 720, acc: 80)) == DwellEnd(outcome: "in", stillMin: 12))

// Kön rör sig framåt 30 m: inget slut.
var moving = QueueDwell(id: "d2", candidates: [venue("a", 40)], start: t0)
for (i, n) in stride(from: 0.0, through: 30, by: 3).enumerated() { assert(moving.add(fix(n, sec: 300 + Double(i) * 60)) == nil) }

// Utfall left: >80 m från dörren; tiden till sista punkten inom 40 m.
var leaving = QueueDwell(id: "d3", candidates: [door], start: t0)
assert(leaving.add(fix(0, sec: 600)) == nil)
assert(leaving.add(fix(-40, sec: 900)) == nil) // 60 m bort: inte nära, inte borta
assert(leaving.add(fix(-70, sec: 960)) == DwellEnd(outcome: "left", stillMin: 10))

// Utfall unknown: 60 min.
var stuck = QueueDwell(id: "d4", candidates: [door], start: t0)
assert(stuck.add(fix(0, sec: 1800)) == nil)
assert(stuck.add(fix(0, sec: 3700)) == DwellEnd(outcome: "unknown", stillMin: 60))
assert(stuck.end("unknown", at: t0.addingTimeInterval(4000)).stillMin == 60)

// "Är kön kvar?": gick förbi stället, men inte den som stod still 2 min.
let check: Set<String> = ["a"]
assert(QueueDetectRules.passed(fix(0, sec: 0), until: t0.addingTimeInterval(30), venues: [door], check: check)?.id == "a")
assert(QueueDetectRules.passed(fix(0, sec: 0), until: t0.addingTimeInterval(200), venues: [door], check: check) == nil)
assert(QueueDetectRules.passed(fix(0, sec: 0), until: t0.addingTimeInterval(30), venues: [door], check: []) == nil)

print("ok")
