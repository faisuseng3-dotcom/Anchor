import Foundation
import DeviceCheck
import CryptoKit

// Bevisar för servern att kömätningen kommer från en äkta Qbar-app. Token (`<exp>.<hex>`) gäller 24 h och sparas.
final class AppAttest {
    static let shared = AppAttest()
    private let defaults = UserDefaults.standard
    private let queue = DispatchQueue(label: "se.qbar.appattest")

    // Svarar nil i simulatorn, på gamla enheter och vid fel; mätningen skickas då utan token.
    func token(base: String, key: String, completion: @escaping (String?) -> Void) {
        queue.async {
            if let t = self.defaults.string(forKey: "qd_attest_token"), let exp = Double(t.split(separator: ".").first ?? ""),
               exp > Date().timeIntervalSince1970 + 600 { return completion(t) }
            let service = DCAppAttestService.shared
            guard service.isSupported else { return completion(nil) }
            self.post(base, key, ["op": "challenge"]) { res in
                guard let challenge = res?["challenge"] as? String else { return completion(nil) }
                let hash = Data(SHA256.hash(data: Data(challenge.utf8)))
                if let keyId = self.defaults.string(forKey: "qd_attest_key") {
                    service.generateAssertion(keyId, clientDataHash: hash) { assertion, err in
                        // Nyckeln ogiltig (t.ex. återställd enhet): attestera en ny nästa gång.
                        if (err as? DCError)?.code == .invalidKey { self.defaults.removeObject(forKey: "qd_attest_key") }
                        guard let assertion = assertion else { return completion(nil) }
                        self.finish(base, key, ["op": "assert", "keyId": keyId, "assertion": assertion.base64EncodedString(), "challenge": challenge], keyId, completion)
                    }
                } else {
                    service.generateKey { keyId, _ in
                        guard let keyId = keyId else { return completion(nil) }
                        service.attestKey(keyId, clientDataHash: hash) { attestation, _ in
                            guard let attestation = attestation else { return completion(nil) }
                            self.finish(base, key, ["op": "attest", "keyId": keyId, "attestation": attestation.base64EncodedString(), "challenge": challenge], keyId, completion)
                        }
                    }
                }
            }
        }
    }

    // Nyckeln sparas först när servern godkänt attesteringen; annars skapas en ny nästa gång.
    private func finish(_ base: String, _ key: String, _ body: [String: Any], _ keyId: String, _ completion: @escaping (String?) -> Void) {
        post(base, key, body) { res in
            guard let token = res?["token"] as? String else { return completion(nil) }
            self.queue.async {
                self.defaults.set(keyId, forKey: "qd_attest_key")
                self.defaults.set(token, forKey: "qd_attest_token")
                completion(token)
            }
        }
    }

    private func post(_ base: String, _ key: String, _ body: [String: Any], _ done: @escaping ([String: Any]?) -> Void) {
        guard let url = URL(string: base + "/functions/v1/app-attest") else { return done(nil) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(key, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, res, _ in
            guard (res as? HTTPURLResponse)?.statusCode == 200, let data = data else { return done(nil) }
            done(try? JSONSerialization.jsonObject(with: data) as? [String: Any])
        }.resume()
    }
}
