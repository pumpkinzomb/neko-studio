//! Sample-aligned shot audio and transition splits. Only numeric inputs cross the ABI.
use std::fmt::Write;

pub(crate) fn tempo(mut rate: f64) -> Option<String> {
    if !(0.25..=2.0).contains(&rate) {
        return None;
    }
    let mut s = String::new();
    if rate != 1.0 {
        if rate < 0.5 {
            s.push_str("atempo=0.5,");
            rate *= 2.0;
        }
        // Match the reference's six significant digits over [0.5, 2].
        let precision = if rate < 1.0 { 6 } else { 5 };
        let text = format!("{rate:.precision$}");
        write!(
            s,
            "atempo={},",
            text.trim_end_matches('0').trim_end_matches('.')
        )
        .ok()?;
    }
    Some(s)
}

fn build(p: [u32; 6], rate: f64) -> Option<String> {
    let [frames, head, tail, fps, gain, audible] = p;
    if !matches!(fps, 24 | 25 | 30 | 50 | 60)
        || gain > 200
        || audible > 1
        || !(0.25..=2.0).contains(&rate)
        || frames == 0
        || head.checked_add(tail)? > frames
    {
        return None;
    }
    let samples = |frame: u32| u64::from(frame) * (48000 / u64::from(fps));
    let mut audio = if audible == 1 && gain != 0 {
        let mut s = String::from("[0:a:0]asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,aformat=sample_fmts=flt:channel_layouts=stereo,");
        s.push_str(&tempo(rate)?);
        if gain != 100 {
            write!(s, "volume={:?},", f64::from(gain) / 100.0).ok()?;
        }
        s.push_str("apad,");
        s
    } else {
        String::from("anullsrc=r=48000:cl=stereo,")
    };
    write!(audio, "atrim=end_sample={}", samples(frames)).ok()?;
    let points = [0, head, frames - tail, frames];
    let spans = points.windows(2).filter(|r| r[0] < r[1]);
    let count = spans.clone().count();
    let mut graph = format!(",split={count}");
    for i in 0..count {
        write!(graph, "[v{i}]").ok()?;
    }
    write!(graph, ";{audio},asplit={count}").ok()?;
    for i in 0..count {
        write!(graph, "[a{i}]").ok()?;
    }
    for (i, r) in spans.enumerate() {
        write!(
            graph,
            ";[v{i}]trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS[vo{i}]",
            r[0], r[1]
        )
        .ok()?;
        write!(
            graph,
            ";[a{i}]atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS[ao{i}]",
            samples(r[0]),
            samples(r[1])
        )
        .ok()?;
    }
    Some(graph)
}

/// # Safety
/// Caller supplies six aligned u32s and a disjoint buffer with cap writable bytes.
#[no_mangle]
pub unsafe extern "C" fn neko_pieces_v1(
    p: *const [u32; 6],
    rate: f64,
    out: *mut u8,
    cap: usize,
) -> usize {
    if p.is_null() || out.is_null() {
        return 0;
    }
    match build(*p, rate) {
        Some(s) if s.len() <= cap => {
            std::ptr::copy_nonoverlapping(s.as_ptr(), out, s.len());
            s.len()
        }
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_and_pitch() {
        let s = build([24, 2, 3, 24, 50, 1], 0.25).unwrap();
        assert!(s.contains("atempo=0.5,atempo=0.5,volume=0.5"));
        assert!(s.contains("atrim=start_sample=4000:end_sample=42000"));
        assert!(build([24, 22, 3, 24, 0, 1], 1.0).is_none());
        assert!(build([1, 0, 0, 25, 1, 1], f64::NAN).is_none());
    }
}
