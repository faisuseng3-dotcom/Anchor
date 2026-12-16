import ActivityKit
import Foundation

// Köklockan. Delas av appen (startar den) och tillägget (ritar den), därför i båda målen.
@available(iOS 16.1, *)
struct QueueActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var aheadLabel: String
    }
    var sessionId: String
    var venueId: String
    var venueName: String
    var startedAt: Date
}
