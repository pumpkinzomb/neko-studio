// Text in single pictures of a local video, with its place. Read by Vision on this Mac, nothing leaves it.
// Times in ms on stdin as a JSON list; boxes in 0..1 of the frame from the top left on stdout.
import Foundation
import Vision
import AVFoundation

struct Box: Encodable { let at_ms: Int; let x, y, w, h: Double; let text: String }

func scan() throws {
    let times = try JSONDecoder().decode([Int].self, from: FileHandle.standardInput.readDataToEndOfFile())
    let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1])))
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 960, height: 960)
    gen.requestedTimeToleranceBefore = CMTime(seconds: 0.3, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: 0.3, preferredTimescale: 600)
    let round4 = { (v: CGFloat) in Double((min(1, max(0, v)) * 10000).rounded() / 10000) }
    var boxes: [Box] = []
    for ms in times {
        autoreleasepool {
            // One picture that cannot be read is a gap in what is known, not a failure of the rest.
            guard let img = try? gen.copyCGImage(at: CMTime(seconds: Double(ms) / 1000, preferredTimescale: 600), actualTime: nil) else { return }
            let text = VNRecognizeTextRequest()
            text.recognitionLevel = .accurate
            text.recognitionLanguages = ["ko-KR", "en-US", "ja-JP"]
            text.usesLanguageCorrection = false
            text.minimumTextHeight = 0.02
            try? VNImageRequestHandler(cgImage: img).perform([text])
            for r in (text.results ?? []).prefix(40) where r.boundingBox.width > 0.1 && r.confidence >= 0.3 {
                let b = r.boundingBox
                boxes.append(Box(at_ms: ms, x: round4(b.minX), y: round4(1 - b.maxY), w: round4(b.width), h: round4(b.height),
                                 text: String((r.topCandidates(1).first?.string ?? "").prefix(200))))
            }
        }
    }
    FileHandle.standardOutput.write(try JSONEncoder().encode(boxes))
}
do { try scan() } catch { exit(2) }
