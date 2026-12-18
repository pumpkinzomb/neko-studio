// Local Vision pass, no network or image files. Return geometry only, never the text.
import Foundation
import Vision
import AVFoundation

struct Box: Encodable {
    let at: Double
    let kind: String
    let x, y, w, h: CGFloat
    init(_ time: Double, _ name: String, _ r: CGRect) {
        at = time; kind = name
        x = r.minX; y = 1 - r.maxY; w = r.width; h = r.height
    }
}

func scan() throws {
    let asset = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 900, height: 1440)
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = CMTime(seconds: 0.06, preferredTimescale: 600)
    let duration = asset.duration.seconds
    guard duration.isFinite, duration > 0, duration < 302 else {exit(2)}
    var boxes: [Box] = []
    let count = min(48, max(1,Int(ceil(duration * 2))))
    for i in 0..<count {
        try autoreleasepool {
            let t = min(max(0,duration - 0.08), (Double(i)+0.5)*duration/Double(count))
            let img = try gen.copyCGImage(at: CMTime(seconds:t,preferredTimescale:600), actualTime:nil)
            let text = VNRecognizeTextRequest()
            text.recognitionLevel = .accurate
            text.recognitionLanguages = ["ko-KR","en-US"]
            text.usesLanguageCorrection = false
            text.minimumTextHeight = 0.013
            let faces = VNDetectFaceRectanglesRequest()
            try VNImageRequestHandler(cgImage:img).perform([text,faces])
            for r in (text.results ?? []).prefix(24) where r.boundingBox.width > 0.04 {
                boxes.append(Box(t,"text",r.boundingBox))
            }
            for r in (faces.results ?? []).prefix(12) where r.confidence > 0.6 && r.boundingBox.width > 0.05 {
                boxes.append(Box(t,"face",r.boundingBox))
            }
        }
    }
    FileHandle.standardOutput.write(try JSONEncoder().encode(boxes))
}
do { try scan() } catch { exit(2) }
