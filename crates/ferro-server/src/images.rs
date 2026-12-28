//! Makes smaller WebP copies of the app's own pictures when a browser first asks for them.
//!
//! Only files in the build can be used, in fixed widths, so visitors cannot fill the disk
//! or make the server fetch other addresses.
use crate::{BoxError, Response, assets::etag_matches, empty, full, manifest::Asset};
use bytes::Bytes;
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use hyper::{HeaderMap, header};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use std::{
    collections::HashMap,
    io::Cursor,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio::sync::Semaphore;

/// Keep in step with packages/ferrojs/src/index.js.
const WIDTHS: [u32; 10] = [160, 320, 480, 640, 828, 1080, 1280, 1600, 1920, 2560];

pub struct Images {
    dist: PathBuf,
    cache: PathBuf,
    quality: f32,
    /// Pictures being made now, so that many visitors cause one conversion.
    running: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Converting needs much CPU and memory, so only a few run at once.
    slots: Arc<Semaphore>,
}

impl Images {
    pub fn new(dist: &Path, quality: u8) -> Self {
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        Self {
            dist: dist.to_owned(),
            // Next to the build, so that the next build does not start over.
            cache: dist.parent().unwrap_or(dist).join("cache/images"),
            quality: quality.clamp(1, 100) as f32,
            running: Default::default(),
            slots: Arc::new(Semaphore::new((cores / 2).max(1))),
        }
    }

    /// Reads `src` and `w` from the query. `None` when they are not valid.
    pub fn parse(query: &str) -> Option<(String, u32)> {
        let get = |name: &str| query.split('&').find_map(|p| p.strip_prefix(name)?.strip_prefix('='));
        let src = percent_encoding::percent_decode_str(get("src")?).decode_utf8().ok()?;
        let width = get("w")?.parse().ok().filter(|w| WIDTHS.contains(w))?;
        Some((src.into_owned(), width))
    }

    /// `Ok(None)` means: send the original file.
    pub async fn serve(&self, asset: &Asset, width: u32, request: &HeaderMap) -> Result<Option<Response>, BoxError> {
        let accepts =
            request.get(header::ACCEPT).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("image/webp"));
        if !accepts || !matches!(&*asset.content_type, "image/jpeg" | "image/png" | "image/webp") {
            return Ok(None);
        }
        let name = format!("{}-{width}-{}", asset.etag.trim_matches('"'), self.quality);
        let etag = format!("\"{name}\"");
        let cache_control =
            if asset.immutable { "public, max-age=31536000, immutable" } else { "public, max-age=0, must-revalidate" };
        let response = hyper::Response::builder()
            .header(header::ETAG, &etag)
            .header(header::CACHE_CONTROL, cache_control)
            .header(header::VARY, "accept");
        let bytes = self.get(asset, width, name).await?;
        // An empty file records that the original is already the best choice.
        if bytes.is_empty() {
            return Ok(None);
        }
        if etag_matches(request, &etag) {
            return Ok(Some(response.status(304).body(empty())?));
        }
        let response = response.header(header::CONTENT_TYPE, "image/webp").header(header::CONTENT_LENGTH, bytes.len());
        Ok(Some(response.body(full(bytes))?))
    }

    async fn get(&self, asset: &Asset, width: u32, name: String) -> Result<Bytes, BoxError> {
        let file = self.cache.join(format!("{name}.webp"));
        if let Ok(bytes) = tokio::fs::read(&file).await {
            return Ok(bytes.into());
        }
        let turn = self.running.lock().unwrap().entry(name.clone()).or_default().clone();
        let guard = turn.lock().await;
        let result = match tokio::fs::read(&file).await {
            Ok(bytes) => Ok(bytes.into()),
            Err(_) => self.make(asset, width, &file).await,
        };
        drop(guard);
        self.running.lock().unwrap().remove(&name);
        result
    }

    async fn make(&self, asset: &Asset, width: u32, file: &Path) -> Result<Bytes, BoxError> {
        let _slot = self.slots.acquire().await?;
        let original = tokio::fs::read(self.dist.join(&asset.file)).await?;
        let quality = self.quality;
        let small = tokio::task::spawn_blocking(move || {
            convert(&original, width, quality).map(|new| if new.len() < original.len() { new } else { vec![] })
        })
        .await??;
        // Written under another name first, so that nobody reads half a picture.
        let part = file.with_extension(format!("{}.part", std::process::id()));
        let saved = async {
            tokio::fs::create_dir_all(&self.cache).await?;
            tokio::fs::write(&part, &small).await?;
            tokio::fs::rename(&part, file).await
        };
        if let Err(error) = saved.await {
            tracing::warn!(%error, "could not save a converted picture; it will be made again next time");
        }
        Ok(small.into())
    }
}

fn convert(original: &[u8], width: u32, quality: f32) -> Result<Vec<u8>, BoxError> {
    let mut reader = ImageReader::new(Cursor::new(original)).with_guessed_format()?;
    let format = reader.format();
    let mut limits = Limits::default();
    limits.max_image_width = Some(16_000);
    limits.max_image_height = Some(16_000);
    limits.max_alloc = Some(512 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    let orientation = decoder.orientation()?;
    let profile = decoder.icc_profile()?;
    let mut picture = DynamicImage::from_decoder(decoder)?;
    // Phones store photos sideways with a note on how to turn them.
    picture.apply_orientation(orientation);
    let mut picture = if picture.color().has_alpha() {
        DynamicImage::ImageRgba8(picture.into_rgba8())
    } else {
        DynamicImage::ImageRgb8(picture.into_rgb8())
    };
    if picture.width() > width {
        let height = (picture.height() as u64 * width as u64).div_ceil(picture.width() as u64) as u32;
        let mut small = DynamicImage::new(width, height, picture.color());
        let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
        Resizer::new().resize(&picture, &mut small, &options)?;
        picture = small;
    }

    let encode = |lossless: bool, quality: f32| -> Result<Vec<u8>, BoxError> {
        let mut config = webp::WebPConfig::new().map_err(|_| "libwebp could not start")?;
        config.lossless = lossless as i32;
        config.quality = quality;
        // Slower, but keeps coloured edges sharp.
        config.use_sharp_yuv = 1;
        let (pixels, w, h) = (picture.as_bytes(), picture.width(), picture.height());
        let encoder = if picture.color().has_alpha() {
            webp::Encoder::from_rgba(pixels, w, h)
        } else {
            webp::Encoder::from_rgb(pixels, w, h)
        };
        Ok(encoder.encode_advanced(&config).map_err(|e| format!("libwebp: {e:?}"))?.to_vec())
    };
    let best = if format == Some(ImageFormat::Png) {
        // Usually a logo, drawing or screenshot, where lossy compression is easy to see.
        let (exact, lossy) = (encode(true, 75.0)?, encode(false, quality.max(90.0))?);
        if exact.len() <= lossy.len() { exact } else { lossy }
    } else {
        encode(false, quality)?
    };
    Ok(match profile {
        Some(profile) => with_profile(&best, &profile, &picture),
        None => best,
    })
}

/// Adds a colour profile. Without it, photos in wide colour (all newer phones) look dull.
/// Layout: <https://developers.google.com/speed/webp/docs/riff_container>
fn with_profile(webp: &[u8], profile: &[u8], picture: &DynamicImage) -> Vec<u8> {
    fn chunk(out: &mut Vec<u8>, id: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(id);
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(data);
        if data.len() % 2 == 1 {
            out.push(0);
        }
    }
    const PROFILE: u8 = 0x20;
    const ALPHA: u8 = 0x10;
    let mut rest = &webp[12..];
    let mut chunks = Vec::new();
    while rest.len() >= 8 {
        let id: [u8; 4] = rest[..4].try_into().unwrap();
        let len = u32::from_le_bytes(rest[4..8].try_into().unwrap()) as usize;
        if &id != b"VP8X" {
            chunks.push((id, &rest[8..8 + len]));
        }
        rest = &rest[(8 + len + len % 2).min(rest.len())..];
    }
    let mut header = [0; 10];
    header[0] = PROFILE | if picture.color().has_alpha() { ALPHA } else { 0 };
    header[4..7].copy_from_slice(&(picture.width() - 1).to_le_bytes()[..3]);
    header[7..10].copy_from_slice(&(picture.height() - 1).to_le_bytes()[..3]);
    let mut out = b"RIFF\0\0\0\0WEBP".to_vec();
    chunk(&mut out, b"VP8X", &header);
    chunk(&mut out, b"ICCP", profile);
    for (id, data) in chunks {
        chunk(&mut out, &id, data);
    }
    let size = out.len() as u32 - 8;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageEncoder, Rgb, RgbImage, RgbaImage, codecs::jpeg::JpegEncoder};

    /// Smooth colour, fine texture and hard edges, like a photo.
    fn photo(w: u32, h: u32) -> RgbImage {
        RgbImage::from_fn(w, h, |x, y| {
            let wave = ((x as f32 / 23.0).sin() * 40.0 + (y as f32 / 17.0).cos() * 40.0) as i32;
            let grain = ((x * 7919 + y * 104729) % 13) as i32;
            let edge = if (x / 150 + y / 150) % 2 == 0 { 40 } else { 0 };
            let c = |base: i32| (base + wave + grain + edge).clamp(0, 255) as u8;
            Rgb([c(150), c(90), c(60)])
        })
    }

    fn jpeg(picture: &RgbImage, profile: Option<&[u8]>) -> Vec<u8> {
        let mut out = vec![];
        let mut encoder = JpegEncoder::new_with_quality(&mut out, 95);
        if let Some(p) = profile {
            encoder.set_icc_profile(p.to_vec()).unwrap();
        }
        encoder.write_image(picture, picture.width(), picture.height(), image::ExtendedColorType::Rgb8).unwrap();
        out
    }

    /// Difference in decibels. Above about 35, people rarely see any.
    fn similarity(a: &RgbImage, b: &RgbImage) -> f64 {
        assert_eq!(a.dimensions(), b.dimensions());
        let sum: f64 = a.as_raw().iter().zip(b.as_raw()).map(|(x, y)| (*x as f64 - *y as f64).powi(2)).sum();
        10.0 * (255.0f64.powi(2) / (sum / a.as_raw().len() as f64)).log10()
    }

    #[test]
    fn photos_shrink_and_still_look_the_same() {
        let source = photo(1200, 900);
        let original = jpeg(&source, None);
        let same_size = convert(&original, 1280, 92.0).unwrap();
        let db = similarity(&image::load_from_memory(&same_size).unwrap().into_rgb8(), &source);
        assert!(db > 35.0, "quality dropped to {db:.1} dB");
        assert!(same_size.len() < original.len(), "{} -> {}", original.len(), same_size.len());
        let small = image::load_from_memory(&convert(&original, 320, 92.0).unwrap()).unwrap();
        assert_eq!((small.width(), small.height()), (320, 240));
    }

    #[test]
    fn drawings_stay_exact_and_see_through() {
        let drawing = RgbaImage::from_fn(300, 200, |x, _| if x < 150 { [200, 0, 0, 255] } else { [0, 0, 0, 0] }.into());
        let mut png = vec![];
        DynamicImage::from(drawing.clone()).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let made = image::load_from_memory(&convert(&png, 640, 92.0).unwrap()).unwrap().into_rgba8();
        for (a, b) in made.pixels().zip(drawing.pixels()) {
            assert!(a == b || (a[3] == 0 && b[3] == 0));
        }
    }

    #[test]
    fn colour_profiles_are_kept() {
        let profile = b"pretend this is Display P3!".to_vec();
        let made = convert(&jpeg(&photo(400, 300), Some(&profile)), 320, 92.0).unwrap();
        let mut decoder = ImageReader::new(Cursor::new(&made)).with_guessed_format().unwrap().into_decoder().unwrap();
        assert_eq!(decoder.icc_profile().unwrap(), Some(profile));
        assert_eq!(image::load_from_memory(&made).unwrap().width(), 320);
    }

    #[test]
    fn only_known_widths_are_accepted() {
        assert_eq!(Images::parse("src=%2Fa%20b.jpg&w=640"), Some(("/a b.jpg".into(), 640)));
        for bad in ["src=/a.jpg&w=641", "src=/a.jpg", "w=640", ""] {
            assert_eq!(Images::parse(bad), None, "{bad}");
        }
        assert!(convert(b"not a picture", 320, 92.0).is_err());
    }
}
