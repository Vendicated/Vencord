// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later
use image::{AnimationDecoder, ImageDecoder, ImageEncoder};
use phoenix_runtime_desktop::vencord_bridge as ui;
use std::{
    io::Cursor,
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
const URL: &str = "https://media.discordapp.net/stickers/1039992459209490513.png";
struct Frame {
    png: Vec<u8>,
    ms: u64,
}
fn decode(bytes: &[u8]) -> Result<Vec<Frame>, String> {
    let mut decoder =
        image::codecs::png::PngDecoder::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let (w, h) = decoder.dimensions();
    if w > 512 || h > 512 {
        return Err("Banner image dimensions exceed the animation budget".into());
    }
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(8 * 1024 * 1024);
    decoder.set_limits(limits).map_err(|e| e.to_string())?;
    let frames = if decoder.is_apng().map_err(|e| e.to_string())? {
        decoder
            .apng()
            .map_err(|e| e.to_string())?
            .into_frames()
            .take(65)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    } else {
        vec![image::Frame::new(
            image::DynamicImage::from_decoder(decoder)
                .map_err(|e| e.to_string())?
                .to_rgba8(),
        )]
    };
    if frames.is_empty() || frames.len() > 64 {
        return Err("Banner animation frame count is unsupported".into());
    }
    let mut result = Vec::new();
    for frame in frames {
        let (n, d) = frame.delay().numer_denom_ms();
        let ms = (u64::from(n) / u64::from(d.max(1))).clamp(10, 10000);
        let image = image::DynamicImage::ImageRgba8(frame.into_buffer())
            .thumbnail(96, 96)
            .to_rgba8();
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(
                &image,
                image.width(),
                image.height(),
                image::ExtendedColorType::Rgba8,
            )
            .map_err(|e| e.to_string())?;
        result.push(Frame { png, ms });
    }
    Ok(result)
}
fn at(frames: &[Frame], elapsed: u64) -> usize {
    let total = frames.iter().map(|f| f.ms).sum::<u64>();
    if total == 0 {
        return 0;
    }
    let mut point = elapsed % total;
    for (i, f) in frames.iter().enumerate() {
        if point < f.ms {
            return i;
        }
        point -= f.ms;
    }
    0
}
struct Animation {
    frames: Vec<Frame>,
    paths: Vec<&'static str>,
    started: Instant,
}
static ANIMATION: OnceLock<Animation> = OnceLock::new();
static REQUESTED: AtomicBool = AtomicBool::new(false);
static PLAYBACK_SEEN: AtomicBool = AtomicBool::new(false);
pub fn render(
    window: *mut std::ffi::c_void,
    app: *mut std::ffi::c_void,
) -> Option<ui::RawAnyElement> {
    if !REQUESTED.swap(true, Ordering::AcqRel) {
        std::thread::spawn(|| {
            let result = (|| {
                let mut response = ureq::Agent::config_builder()
                    .timeout_global(Some(Duration::from_secs(15)))
                    .build()
                    .new_agent()
                    .get(URL)
                    .call()
                    .map_err(|_| "Could not load the animated Vencord banner".to_owned())?;
                let bytes = response
                    .body_mut()
                    .with_config()
                    .limit(1024 * 1024)
                    .read_to_vec()
                    .map_err(|e| e.to_string())?;
                let frames = decode(&bytes)?;
                let paths = frames
                    .iter()
                    .map(|f| {
                        ui::register_image(&f.png)
                            .ok_or("Native banner asset registration failed".to_owned())
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                super::log(&format!(
                    "Settings: banner animation decoded {} frames",
                    frames.len()
                ));
                let _ = ANIMATION.set(Animation {
                    frames,
                    paths,
                    started: Instant::now(),
                });
                ui::refresh();
                Ok::<_, String>(())
            })();
            if let Err(error) = result {
                super::log(&format!("Settings: {error}"));
            }
        });
    }
    let source = if let Some(animation) = ANIMATION.get() {
        let index = at(
            &animation.frames,
            animation.started.elapsed().as_millis() as u64,
        );
        if animation.frames.len() > 1 {
            let scheduled = unsafe { ui::request_animation_frame(window, app) };
            if index > 0 && !PLAYBACK_SEEN.swap(true, Ordering::AcqRel) {
                super::log(&format!(
                    "Settings: banner advanced to frame {index}; native animation scheduling={scheduled}"
                ));
            }
        }
        animation.paths[index]
    } else {
        URL
    };
    ui::image_any(source, 65.0, 65.0, 0.0)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn apng() -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, 1, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_animated(2, 0).unwrap();
            encoder.set_frame_delay(4, 100).unwrap();
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(&[255, 0, 0, 255]).unwrap();
            writer.set_frame_delay(8, 100).unwrap();
            writer.write_image_data(&[0, 0, 255, 255]).unwrap();
        }
        bytes
    }
    #[test]
    fn animated_png_preserves_frames_and_frame_timing() {
        let frames = decode(&apng()).unwrap();
        assert_eq!(
            frames.len(),
            2,
            "APNG must not be flattened into its still preview"
        );
        assert_eq!((frames[0].ms, frames[1].ms), (40, 80));
        assert_eq!(
            image::load_from_memory(&frames[0].png)
                .unwrap()
                .to_rgba8()
                .get_pixel(0, 0)
                .0,
            [255, 0, 0, 255]
        );
        assert_eq!(
            image::load_from_memory(&frames[1].png)
                .unwrap()
                .to_rgba8()
                .get_pixel(0, 0)
                .0,
            [0, 0, 255, 255]
        );
        assert_eq!(
            [
                at(&frames, 0),
                at(&frames, 39),
                at(&frames, 40),
                at(&frames, 119),
                at(&frames, 120)
            ],
            [0, 0, 1, 1, 0]
        );
    }
}
