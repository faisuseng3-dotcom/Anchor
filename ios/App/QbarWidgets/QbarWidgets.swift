import ActivityKit
import SwiftUI
import WidgetKit

@main
struct QbarWidgets: WidgetBundle {
    var body: some Widget { QueueActivityWidget() }
}

struct QueueActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: QueueActivityAttributes.self) { ctx in
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(ctx.attributes.venueName).font(.headline).lineLimit(1)
                        Text(ctx.state.aheadLabel).font(.subheadline).foregroundColor(.secondary)
                    }
                    Spacer()
                    QueueClock(startedAt: ctx.attributes.startedAt).font(.title2.monospacedDigit())
                }
                QueueButtons(venueId: ctx.attributes.venueId)
            }
            .padding()
            .activityBackgroundTint(Color(red: 0.043, green: 0.043, blue: 0.051))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { ctx in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(ctx.attributes.venueName).font(.headline).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    QueueClock(startedAt: ctx.attributes.startedAt).font(.headline.monospacedDigit())
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(ctx.state.aheadLabel).font(.subheadline).foregroundColor(.secondary)
                        QueueButtons(venueId: ctx.attributes.venueId)
                    }
                }
            } compactLeading: {
                Text("Kö")
            } compactTrailing: {
                QueueClock(startedAt: ctx.attributes.startedAt).monospacedDigit().frame(maxWidth: 52)
            } minimal: {
                Image(systemName: "person.3.fill")
            }
        }
    }
}

// Räknar upp från när kön började; systemet uppdaterar texten utan att appen kör.
struct QueueClock: View {
    let startedAt: Date
    var body: some View { Text(startedAt, style: .timer).multilineTextAlignment(.trailing) }
}

// Samma svar som i appen; länkarna öppnar appen som avslutar kön (appUrlOpen).
struct QueueButtons: View {
    let venueId: String
    var body: some View {
        HStack(spacing: 8) {
            button("Inne", "qbar://inne/", primary: true)
            button("Gav upp", "qbar://gav-upp/", primary: false)
        }
    }

    private func button(_ title: String, _ prefix: String, primary: Bool) -> some View {
        Link(destination: URL(string: prefix + (venueId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ""))!) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .foregroundColor(primary ? .black : .white)
                .background(primary ? Color.white : Color.white.opacity(0.15))
                .clipShape(Capsule())
        }
    }
}
