import CoreGraphics
import XCTest
@testable import OrcaComputerUseMacOSCore

final class VisualIndexAndIsolationTests: XCTestCase {
    func testShouldTriggerFallbackRespectsExplicitFlagsAndSparseTree() {
        XCTAssertTrue(VisualIndex.shouldTriggerFallback(explicitOcr: true, elementCount: 120))
        XCTAssertFalse(VisualIndex.shouldTriggerFallback(explicitOcr: false, elementCount: 0))
        XCTAssertTrue(VisualIndex.shouldTriggerFallback(explicitOcr: nil, elementCount: 2))
        XCTAssertFalse(VisualIndex.shouldTriggerFallback(explicitOcr: nil, elementCount: 15))
    }

    func testRegionJsonSchemaMatchesCrossPlatformContract() {
        let region = VisualIndex.Region(
            ref: "v1",
            text: "Send",
            bounds: CGRect(x: 100.25, y: 200.5, width: 64, height: 28),
            confidence: 0.985,
            source: "apple-vision"
        )
        let json = region.jsonDictionary()
        XCTAssertEqual(json["ref"] as? String, "v1")
        XCTAssertEqual(json["text"] as? String, "Send")
        XCTAssertEqual(json["source"] as? String, "apple-vision")
        XCTAssertEqual(region.centerPoint, CGPoint(x: 132.25, y: 214.5))
    }

    func testSha1SessionChannelIsolationIsDeterministicAndDistinct() {
        let a1 = SessionChannelIsolation.Identity(
            userId: "uid:501",
            profileId: "default",
            workspaceId: "ws-1",
            sessionId: "sess-a",
            channelId: "primary"
        )
        let a2 = SessionChannelIsolation.Identity(
            userId: "uid:501",
            profileId: "default",
            workspaceId: "ws-1",
            sessionId: "sess-a",
            channelId: "primary"
        )
        let b = SessionChannelIsolation.Identity(
            userId: "uid:502",
            profileId: "default",
            workspaceId: "ws-1",
            sessionId: "sess-a",
            channelId: "primary"
        )
        XCTAssertEqual(SessionChannelIsolation.sha1Hex(for: a1), SessionChannelIsolation.sha1Hex(for: a2))
        XCTAssertNotEqual(SessionChannelIsolation.sha1Hex(for: a1), SessionChannelIsolation.sha1Hex(for: b))
        let socketPath = SessionChannelIsolation.isolatedSocketPath(for: a1, baseDirectory: "/tmp")
        XCTAssertLessThanOrEqual(socketPath.utf8.count, SessionChannelIsolation.maxUnixSocketPathBytes)
        XCTAssertTrue(socketPath.hasSuffix(".sock"))
    }
}
