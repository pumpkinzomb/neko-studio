"""Read-only review of a fixed opening title in a local constant-rate export.

Select the text region in normalized coordinates and a frame containing the title.
Exit codes: 0 clean, 1 unexpected title, 2 incomplete scan or unusable reference.
"""
import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np


def runs(scores, fps, until, threshold=.75):
    intervals = []
    start = None
    for i, score in enumerate([*scores, 0]):
        if score >= threshold and start is None:
            start = i
        if score < threshold and start is not None:
            intervals.append([start, i])
            start = None
    limit = round(until * fps)
    flags = []
    for j, (a, b) in enumerate(intervals):
        if j or b > limit:
            flags.append({"reason": "reappeared" if j else "overrun",
                          "startFrame": a if j else limit, "endExclusive": b,
                          "seconds": [round((a if j else limit)/fps, 3), round(b/fps, 3)]})
    return {"frames": len(scores), "fps": fps, "visibleRanges": intervals,
            "issues": flags, "status": "inconclusive" if not intervals else "review" if flags else "pass"}


def check(path, roi, until, sample=0):
    if not Path(path).is_file():
        raise ValueError("Expected a local video")
    x,y,w,h = roi
    if not (0 <= x < x+w <= 1 and 0 <= y < y+h <= 1 and 0 <= sample < until and math.isfinite(until)):
        raise ValueError("Check ROI, sample and end time")
    cap = cv2.VideoCapture(str(path))
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        expected = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not 0 < fps <= 240 or not expected or until*fps >= expected:
            raise ValueError("Unknown frame count, FPS or invalid title end")
        idx = round(sample * fps)
        def edges(frame):
            height, width = frame.shape[:2]
            crop = frame[round(y*height):round((y+h)*height), round(x*width):round((x+w)*width)]
            if min(crop.shape[:2]) < 8:
                raise ValueError("Text region too small")
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            small = cv2.resize(gray, (240, 52), interpolation=cv2.INTER_AREA).astype(np.float32)
            return small - cv2.GaussianBlur(small,(9,9),2)
        if idx:
            cap.set(cv2.CAP_PROP_POS_FRAMES,idx)
        ok, ref = cap.read()
        if not ok:
            raise ValueError("Reference unavailable")
        target = edges(ref)
        energy = float(np.sum(target*target))
        if target.std() < 8:
            raise ValueError("Select a frame with clearly visible lettering")
        cap.set(cv2.CAP_PROP_POS_FRAMES,0)
        scores = []
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            current = edges(frame)
            # Contrast changes behind white text must not appear as a cut.
            # Require matching strokes and enough actual contrast to be visible.
            strength = float(np.sum(current*current))
            similarity = float(np.sum(target*current))/math.sqrt(energy*max(strength,1))
            scores.append(similarity if strength >= .04*energy else 0.0)
        if len(scores) != expected or scores[idx] < .75:
            raise ValueError("Incomplete decode or reference mismatch")
        return runs(scores, fps, until)
    finally:
        cap.release()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("video",type=Path)
    p.add_argument("--roi",nargs=4,required=True,type=float,metavar=("X","Y","W","H"))
    p.add_argument("--until",required=True,type=float)
    p.add_argument("--sample",default=0,type=float)
    args = p.parse_args()
    try:
        result = check(args.video,args.roi,args.until,args.sample)
    except (ValueError, OSError, cv2.error) as exc:
        print(json.dumps({"status":"inconclusive","error":str(exc)}))
        return 2
    print(json.dumps(result))
    return {"pass":0, "review":1, "inconclusive":2}[result["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
