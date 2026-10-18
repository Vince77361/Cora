import Vision
import AppKit
import Foundation

var result: [String: [[String: Any]]] = [:]
for arg in CommandLine.arguments.dropFirst() {
  guard let img = NSImage(contentsOf: URL(fileURLWithPath: arg)) else { FileHandle.standardError.write("cannot read \(arg)\n".data(using: .utf8)!); exit(2) }
  var rect = CGRect(origin: .zero, size: img.size)
  guard let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { exit(2) }
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.recognitionLanguages = ["ko-KR", "en-US"]
  req.usesLanguageCorrection = false
  try VNImageRequestHandler(cgImage: cg).perform([req])
  var boxes: [[String: Any]] = []
  for o in req.results ?? [] {
    guard let c = o.topCandidates(1).first else { continue }
    let b = o.boundingBox
    boxes.append(["text": c.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height])
  }
  result[arg] = boxes
}
let data = try JSONSerialization.data(withJSONObject: result)
FileHandle.standardOutput.write(data)
