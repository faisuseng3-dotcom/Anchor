import ActivityKit
import Capacitor
import Foundation

// Köklockan på låsskärmen och i Dynamic Island. Före iOS 16.1, eller med Live Activities avslaget, svarar alla anrop ändå.
@objc(LiveQueuePlugin)
public class LiveQueuePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveQueuePlugin"
    public let jsName = "LiveQueue"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
    ]

    // startedAt: ms sedan 1970 (Date.now() i webben).
    @objc func start(_ call: CAPPluginCall) {
        guard let sessionId = call.getString("sessionId"), let venueId = call.getString("venueId"),
              let venueName = call.getString("venueName"), let startedAt = call.getDouble("startedAt"),
              let ahead = call.getString("aheadLabel") else { return call.reject("sessionId, venueId, venueName, startedAt och aheadLabel krävs") }
        guard #available(iOS 16.1, *), ActivityAuthorizationInfo().areActivitiesEnabled else { return call.resolve() }
        Task {
            // En kö i taget: en ny ersätter den gamla.
            for a in Activity<QueueActivityAttributes>.activities { await a.end(dismissalPolicy: .immediate) }
            let attrs = QueueActivityAttributes(sessionId: sessionId, venueId: venueId, venueName: venueName,
                                                startedAt: Date(timeIntervalSince1970: startedAt / 1000))
            do {
                _ = try Activity.request(attributes: attrs, contentState: .init(aheadLabel: ahead))
                call.resolve()
            } catch {
                call.reject("Köklockan kunde inte starta: \(error.localizedDescription)")
            }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let ahead = call.getString("aheadLabel") else { return call.reject("aheadLabel saknas") }
        guard #available(iOS 16.1, *) else { return call.resolve() }
        Task {
            for a in Activity<QueueActivityAttributes>.activities { await a.update(using: .init(aheadLabel: ahead)) }
            call.resolve()
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        guard #available(iOS 16.1, *) else { return call.resolve() }
        Task {
            for a in Activity<QueueActivityAttributes>.activities { await a.end(dismissalPolicy: .immediate) }
            call.resolve()
        }
    }
}
