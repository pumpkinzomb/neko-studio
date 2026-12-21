//! Fixed-format layer filters. No file names, text, or arbitrary expressions cross the ABI.
fn build(p: &[u32], duration: f64, rate: f64) -> Option<String> {
    let [kind, i, idx, prev, start, stop, fps, width, height, x, y, opacity, float_rate] =
        *<&[u32; 13]>::try_from(p).ok()?;
    if i >= 52
        || idx > 128
        || prev > i
        || opacity > 100
        || x > 100
        || y > 100
        || !matches!(fps, 24 | 25 | 30 | 50 | 60)
    {
        return None;
    }
    if kind <= 1 {
        if start >= stop
            || stop > 216000
            || !(1..=16384).contains(&width)
            || !(1..=16384).contains(&height)
            || !(0.25..=2.).contains(&rate)
        {
            return None;
        }
        let label = if prev == 0 {
            "[maincut]".into()
        } else {
            format!("[stack{}]", prev - 1)
        };
        let (ox, oy) = match kind {
            1 => (
                format!("(W-{width})*{x}/100+({width}-w)/2"),
                format!("(H-{height})*{y}/100+({height}-h)/2"),
            ),
            _ => (format!("(W-w)*{x}/100"), format!("(H-h)*{y}/100")),
        };
        let rate = if float_rate == 1 {
            format!("{rate:?}")
        } else {
            rate.to_string()
        };
        let alpha = opacity as f64 / 100.;
        return Some(format!(";[{idx}:v:0]settb=AVTB,setpts=(PTS-STARTPTS)/{rate},fps={fps},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuva420p,colorchannelmixer=aa={alpha:?},setpts=PTS+{start}/{fps}/TB[ins{i}];{label}[ins{i}]overlay=x={ox}:y={oy}:repeatlast=1:enable='gte(n,{start})*lt(n,{stop})'[stack{i}]"));
    }
    if !duration.is_finite() || duration <= 0. || duration > 3600.001 || start > 3600100 {
        return None;
    }
    let label = if prev == 0 {
        "a".into()
    } else {
        format!("mix{}", prev - 1)
    };
    let prefix = match kind {
        3 => {
            let tempo = crate::pieces::tempo(rate)?;
            let gain = opacity as f64 / 100.;
            format!(";[{idx}:a:0]asetpts=PTS-STARTPTS,aresample=48000,{tempo}atrim=duration={duration:.6},volume={gain:?},")
        }
        4 | 5 => {
            let (freq, d) = if kind == 4 {
                (1318, duration.min(0.35))
            } else {
                (480, duration.min(0.105))
            };
            format!(";sine=frequency={freq}:sample_rate=48000:duration={d:.6},afade=t=out:st=0:d={d:.6},")
        }
        _ => return None,
    };
    Some(format!("{prefix}adelay={start}:all=1[fx{i}];[{label}][fx{i}]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97:level=0:latency=1[mix{i}]"))
}

/// # Safety
/// The caller supplies 13 aligned readable u32 values, and a disjoint
/// writable buffer of cap bytes. No pointers are retained.
#[no_mangle]
pub unsafe extern "C" fn neko_layer_v2(
    params: *const u32,
    duration: f64,
    rate: f64,
    out: *mut u8,
    cap: usize,
) -> usize {
    if params.is_null() || out.is_null() {
        return 0;
    }
    match build(std::slice::from_raw_parts(params, 13), duration, rate) {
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
    fn validates_and_keeps_previous_labels() {
        let mut p = [3, 3, 4, 1, 100, 0, 24, 0, 0, 0, 0, 100, 0];
        assert!(build(&p, 1.5, 1.).unwrap().contains("[mix0][fx3]"));
        p[3] = 4;
        assert!(build(&p, 1.5, 1.).is_none());
        p[3] = 0;
        assert!(build(&p, f64::NAN, 1.).is_none());
    }
}
