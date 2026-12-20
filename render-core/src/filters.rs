//! Only validated numeric values and closed enums cross the graph boundary.
use std::fmt::Write;

fn even(value: f64) -> u32 {
    let half = value * 0.5;
    let n = half.floor() as u32;
    (n + u32::from(half.fract() > 0.5 || (half.fract() == 0.5 && n % 2 == 1))) * 2
}

fn framing(w: u32, h: u32, zoom: f64, x: f64, y: f64, fit: bool, grade: u32) -> Option<String> {
    if !(1..=16384).contains(&w)
        || !(1..=16384).contains(&h)
        || !(1.0..=4.0).contains(&zoom)
        || !(0.0..=1.0).contains(&x)
        || !(0.0..=1.0).contains(&y)
    {
        return None;
    }
    let mut graph = if fit {
        format!("scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad={w}:{h}:trunc((ow-iw)*{x:.6}/2)*2:trunc((oh-ih)*{y:.6}/2)*2:color=0x101017")
    } else {
        let (zw, zh) = if zoom == 1.0 {
            (w, h)
        } else {
            (even(w as f64 * zoom), even(h as f64 * zoom))
        };
        format!("scale={zw}:{zh}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h}:x=(iw-ow)*{x:.6}:y=(ih-oh)*{y:.6}")
    };
    graph.push_str(match grade {
        0 => "",
        1 => ",eq=gamma=1.07:contrast=1.025:saturation=1.09,colorbalance=rm=.024:gm=.005:bs=.012",
        2 => ",eq=gamma=1.19:contrast=1.025:saturation=1.08,colorbalance=rm=.025:bs=.022",
        _ => return None,
    });
    Some(graph)
}

fn transition(fps: u32, frames: u32, style: u32) -> Option<String> {
    if !matches!(fps, 24 | 25 | 30 | 50 | 60) || !(1..=90).contains(&frames) {
        return None;
    }
    let name = ["fade", "fadeblack", "wipeleft", "slideright"].get(style as usize)?;
    let seconds = frames as f64 / fps as f64;
    let samples = frames * (48000 / fps);
    let mut s = format!("[0:v]fps={fps},settb=1/{fps}[x];[1:v]fps={fps},settb=1/{fps}[y];");
    write!(s,"[x][y]xfade=transition={name}:duration={seconds:.6}:offset=0,trim=end_frame={frames},format=yuv420p[v];[0:a][1:a]acrossfade=d={seconds:.6}:c1=tri:c2=tri,apad,atrim=end_sample={samples}[a]").ok()?;
    Some(s)
}

/// # Safety
/// out must be writable for cap bytes. No pointers are retained. No terminator.
#[no_mangle]
pub unsafe extern "C" fn neko_graph_v1(
    op: u32,
    a: u32,
    b: u32,
    x: f64,
    y: f64,
    zoom: f64,
    style: u32,
    out: *mut u8,
    cap: usize,
) -> usize {
    let graph = match op {
        0 | 1 => framing(a, b, zoom, x, y, op == 1, style),
        2 => transition(a, b, style),
        _ => None,
    };
    match graph {
        Some(s) if !out.is_null() && s.len() <= cap => {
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
    fn rounding_and_bounds() {
        assert_eq!((even(101.), even(103.)), (100, 104));
        assert!(framing(720, 1280, 1., f64::NAN, 0.5, false, 0).is_none());
        assert!(transition(24, 6, 0)
            .unwrap()
            .ends_with("atrim=end_sample=12000[a]"));
        assert!(transition(30, 5, 4).is_none());
    }
}
