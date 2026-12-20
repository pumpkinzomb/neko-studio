"""Two-pass true-peak normalization of the finished mix, never individual sources."""
import re


def normalize_mix(ffmpeg, source, target, bitrate, run, timeout):
    def measure(path):
        log = run([ffmpeg, '-nostdin', '-hide_banner', '-nostats', '-loglevel', 'info',
                   '-i', str(path), '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=verbose',
                   '-f', 'null', '-'], timeout=timeout, meter=True)
        match = re.search(rb'Peak:\s+(-?\d+(?:\.\d+)?|-inf) dBFS', log)
        if not match:
            raise RuntimeError('Could not measure final mix true peak')
        return None if match[1] == b'-inf' else float(match[1])

    before = measure(source)
    # Keep silence silent. Avoid turning a near-silent noise floor into a loud track.
    gain = 0 if before is None else min(12., -1.5 - before)
    for attempt in range(3):
        output = source.with_name(f'peak-{attempt}.mp4')
        run([ffmpeg, '-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-i', str(source),
             '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-af', f'volume={gain:.3f}dB',
             '-c:a', 'aac', '-b:a', bitrate, '-ar', '48000', '-ac', '2',
             '-movflags', '+faststart', str(output)], timeout=timeout)
        after = measure(output)
        if after is None or after <= -1.1:
            output.replace(target)
            return dict(beforeDbTP=before, afterDbTP=after, gainDb=round(gain, 3))
        # AAC can create new peaks. Retry from lossless PCM, not the last AAC.
        gain -= after + 1.5
        output.unlink()
    raise RuntimeError('AAC true peak exceeds -1 dBTP')
