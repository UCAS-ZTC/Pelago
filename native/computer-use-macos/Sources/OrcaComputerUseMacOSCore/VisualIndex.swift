import CoreGraphics
import Foundation
import ImageIO
import Vision

/// Apple Vision OCR fallback for accessibility-sparse windows (WeChat, WPS, Qt,
/// custom-drawn canvases, legacy ERP). Emits the same normalized `v1..vN` schema
/// used by the Windows WinRT OCR provider and Pelago TypeScript bridge.
public enum VisualIndex {
    public struct Region: Sendable, Equatable {
        public let ref: String
        public let text: String
        public let bounds: CGRect // window pixel coordinates, origin top-left
        public let confidence: Float
        public let source: String

        public init(
            ref: String,
            text: String,
            bounds: CGRect,
            confidence: Float,
            source: String = "apple-vision"
        ) {
            self.ref = ref
            self.text = text
            self.bounds = bounds
            self.confidence = confidence
            self.source = source
        }

        public var centerPoint: CGPoint {
            CGPoint(x: bounds.midX, y: bounds.midY)
        }

        public func jsonDictionary() -> [String: Any] {
            [
                "ref": ref,
                "text": text,
                "bounds": [
                    "x": (bounds.origin.x * 100).rounded() / 100,
                    "y": (bounds.origin.y * 100).rounded() / 100,
                    "width": max(1, (bounds.size.width * 100).rounded() / 100),
                    "height": max(1, (bounds.size.height * 100).rounded() / 100),
                ],
                "confidence": max(0, min(1, Double((confidence * 1000).rounded() / 1000))),
                "source": source,
            ]
        }
    }

    public static let defaultMaxResults = 80
    public static let sparseTreeThreshold = 3
    public static let defaultLanguages = ["en-US", "zh-Hans"]

    public static func shouldTriggerFallback(
        explicitOcr: Bool?,
        elementCount: Int,
        sparseThreshold: Int = sparseTreeThreshold
    ) -> Bool {
        if explicitOcr == true {
            return true
        }
        if explicitOcr == false {
            return false
        }
        return elementCount <= sparseThreshold
    }

    public static func index(
        imagePath: String,
        windowSize: CGSize? = nil,
        languages: [String] = defaultLanguages,
        maxResults: Int = defaultMaxResults
    ) -> [Region] {
        let url = URL(fileURLWithPath: imagePath)
        guard let dataProvider = CGDataProvider(url: url as CFURL),
              let source = CGImageSourceCreateWithDataProvider(dataProvider, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil)
        else {
            return []
        }
        return index(
            cgImage: cgImage,
            windowSize: windowSize,
            languages: languages,
            maxResults: maxResults
        )
    }

    public static func index(
        cgImage: CGImage,
        windowSize: CGSize? = nil,
        languages: [String] = defaultLanguages,
        maxResults: Int = defaultMaxResults
    ) -> [Region] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .fast
        request.usesLanguageCorrection = false
        request.recognitionLanguages = languages.isEmpty ? defaultLanguages : languages

        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        do {
            try handler.perform([request])
        } catch {
            return []
        }

        let targetWidth = windowSize.map(\.width) ?? CGFloat(cgImage.width)
        let targetHeight = windowSize.map(\.height) ?? CGFloat(cgImage.height)
        guard targetWidth > 0, targetHeight > 0 else {
            return []
        }

        var raw: [(text: String, bounds: CGRect, confidence: Float)] = []
        for observation in request.results ?? [] {
            guard let top = observation.topCandidates(1).first else { continue }
            let text = top.string
                .components(separatedBy: .whitespacesAndNewlines)
                .filter { !$0.isEmpty }
                .joined(separator: " ")
            guard !text.isEmpty else { continue }
            // Vision uses normalized (0..1) bottom-left coordinates; flip Y to top-left window space.
            let nb = observation.boundingBox
            let rect = CGRect(
                x: max(0, nb.origin.x * targetWidth),
                y: max(0, (1 - nb.origin.y - nb.size.height) * targetHeight),
                width: max(1, nb.size.width * targetWidth),
                height: max(1, nb.size.height * targetHeight)
            )
            raw.append((text: text, bounds: rect, confidence: top.confidence))
        }

        raw.sort { left, right in
            let dy = left.bounds.origin.y - right.bounds.origin.y
            if abs(dy) > 10 {
                return dy < 0
            }
            if left.bounds.origin.x != right.bounds.origin.x {
                return left.bounds.origin.x < right.bounds.origin.x
            }
            return left.bounds.origin.y < right.bounds.origin.y
        }

        let limit = max(1, maxResults)
        return raw.prefix(limit).enumerated().map { idx, item in
            Region(
                ref: "v\(idx + 1)",
                text: item.text,
                bounds: item.bounds,
                confidence: item.confidence,
                source: "apple-vision"
            )
        }
    }

    public static func renderTreeLines(_ regions: [Region]) -> [String] {
        guard !regions.isEmpty else { return [] }
        var lines = ["[Visual OCR Targets]"]
        for region in regions {
            let safe = region.text
                .replacingOccurrences(of: "\n", with: " ")
                .replacingOccurrences(of: "\r", with: " ")
                .replacingOccurrences(of: "\"", with: "\\\"")
            let x = Int(region.bounds.origin.x.rounded())
            let y = Int(region.bounds.origin.y.rounded())
            let w = Int(region.bounds.size.width.rounded())
            let h = Int(region.bounds.size.height.rounded())
            lines.append("  [\(region.ref)] \"\(safe)\" (x=\(x), y=\(y), \(w)x\(h))")
        }
        return lines
    }
}
