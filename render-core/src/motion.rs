//! Build all five animated FFmpeg expressions in one pass across the FFI.
use std::fmt::Write;

fn curve(keys: &[[i32; 8]], prop: usize, clock: &str) -> String {
    let mut out = format!("({}", keys[0][prop]);
    for pair in keys.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        let delta = b[prop] - a[prop];
        if delta == 0 {
            continue;
        }
        let u = format!("clip((({clock})-({}))/{},", a[0], b[0] - a[0]) + "0,1)";
        let ramp = match a[5] {
            1 => format!("({u}*{u})"),
            2 => format!("({u}*(2-{u}))"),
            3 => format!("({u}*{u}*(3-2*{u}))"),
            4 => {
                let (p, q) = (a[6], a[7]);
                let (x, y, z) = (
                    (3 * p) as f64 / 100.,
                    (3 * q - 6 * p) as f64 / 100.,
                    1. + (3 * (p - q)) as f64 / 100.,
                );
                format!("({u}*({x:?}+{u}*({y:?}+{u}*{z:?})))")
            }
            _ => u,
        };
        write!(&mut out, "+{delta}*{ramp}").unwrap();
    }
    out.push(')');
    out
}

/// # Safety
/// input must contain count aligned rows of eight i32; output must be a
/// writable non-overlapping byte buffer of the stated capacity.
#[no_mangle]
pub unsafe extern "C" fn neko_motion_v1(
    input: *const [i32; 8],
    count: usize,
    start: u32,
    fps: u32,
    output: *mut u8,
    cap: usize,
) -> usize {
    if input.is_null()
        || output.is_null()
        || !(1..=32).contains(&count)
        || !matches!(fps, 24 | 25 | 30 | 50 | 60)
    {
        return 0;
    }
    let rows = std::slice::from_raw_parts(input, count);
    if rows.iter().any(|r| {
        !(-86400000..=86400000).contains(&r[0])
            || r[1..].iter().any(|v| !(0..=100).contains(v))
            || r[5] > 4
    }) || rows.windows(2).any(|w| w[0][0] >= w[1][0])
    {
        return 0;
    }
    let main = format!("(t*{fps}-{start})*1000/{fps}");
    let result = [
        curve(rows, 1, &main),
        curve(rows, 2, &main),
        // scale counts n from 1, one frame ahead of the preview; its t starts at 0.
        curve(rows, 3, "t*1000"),
        curve(rows, 4, &format!("N*1000/{fps}")),
        curve(rows, 3, &main),
    ]
    .join("\n");
    if result.len() > cap {
        return 0;
    }
    std::ptr::copy_nonoverlapping(result.as_ptr(), output, result.len());
    result.len()
}
#[test]
fn flat_and_decreasing() {
    let rows = [
        [0, 50, 50, 80, 100, 0, 0, 0],
        [100, 50, 40, 50, 100, 0, 0, 0],
    ];
    assert_eq!(curve(&rows, 1, "n"), "(50)");
    assert_eq!(curve(&rows, 2, "n"), "(50+-10*clip(((n)-(0))/100,0,1))");
}
