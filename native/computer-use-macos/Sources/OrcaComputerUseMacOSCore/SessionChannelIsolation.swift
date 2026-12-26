import CryptoKit
import Foundation

/// Deterministic SHA-1 socket/channel naming matching TypeScript `session-pipe-isolation.ts`,
/// ensuring parallel or multi-user macOS desktop automation sessions never collide.
public enum SessionChannelIsolation {
    public static let maxUnixSocketPathBytes = 103
    private static let shortHashLength = 16

    public struct Identity: Sendable, Equatable {
        public let userId: String
        public let profileId: String
        public let workspaceId: String
        public let sessionId: String
        public let channelId: String

        public init(
            userId: String = "uid:\(getuid())",
            profileId: String = "default",
            workspaceId: String = "global",
            sessionId: String = "default",
            channelId: String = "primary"
        ) {
            self.userId = userId
            self.profileId = profileId
            self.workspaceId = workspaceId
            self.sessionId = sessionId
            self.channelId = channelId
        }
    }

    public static func sha1Hex(for identity: Identity) -> String {
        let segments = [
            identity.userId,
            identity.profileId,
            identity.workspaceId,
            identity.sessionId,
            identity.channelId,
        ].map { $0.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\0", with: "") }
        let canonical = segments.joined(separator: "\0")
        let digest = Insecure.SHA1.hash(data: Data(canonical.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    public static func isolatedSocketPath(
        for identity: Identity,
        baseDirectory: String = NSTemporaryDirectory()
    ) -> String {
        let shortHash = String(sha1Hex(for: identity).prefix(shortHashLength))
        let fileName = "pelago-cu-\(shortHash).sock"
        let trimmedBase = baseDirectory.hasSuffix("/") ? String(baseDirectory.dropLast()) : baseDirectory
        let candidate = "\(trimmedBase)/\(fileName)"
        if candidate.utf8.count <= maxUnixSocketPathBytes {
            return candidate
        }
        return "/tmp/\(fileName)"
    }
}
