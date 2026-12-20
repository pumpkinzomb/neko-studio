//! Rasterize an antialiased 8-bit glyph coverage mask into an RGBA tile.
//! Matches the editor's straight-channel blend (not source-over).
fn paint(dst: &mut [u8], mask: &[u8], ink: [u8; 4]) {
    for (pixel, &alpha) in dst.chunks_exact_mut(4).zip(mask) {
        match alpha {
            0 => continue,
            255 => pixel.copy_from_slice(&ink),
            _ => {
                let a = u32::from(alpha);
                if pixel[3] == 0 {
                    pixel[..3].copy_from_slice(&ink[..3]);
                }
                for (d, s) in pixel.iter_mut().zip(ink) {
                    *d = ((u32::from(*d) * (255 - a) + u32::from(s) * a + 127) / 255) as u8;
                }
            }
        }
    }
}

/// # Safety
/// Destination must be writable and distinct from the readable mask.
/// Both arrays must remain valid until return. Ink is packed in RGBA order.
#[no_mangle]
pub unsafe extern "C" fn neko_paint_v1(
    dst: *mut u8,
    bytes: usize,
    mask: *const u8,
    count: usize,
    ink: u32,
) -> bool {
    if dst.is_null() || mask.is_null() || count > 16_777_216 || bytes != count * 4 {
        return false;
    }
    paint(
        std::slice::from_raw_parts_mut(dst, bytes),
        std::slice::from_raw_parts(mask, count),
        ink.to_be_bytes(),
    );
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mask_edges() {
        let mut data = [0; 12];
        paint(&mut data, &[0, 128, 255], [255, 127, 0, 150]);
        assert_eq!(data, [0, 0, 0, 0, 255, 127, 0, 75, 255, 127, 0, 150]);
    }
}
