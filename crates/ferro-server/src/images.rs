//! Makes smaller copies of pictures when a browser first asks for them, or during the build.
//!
//! WebP is made at once. AVIF is half the size but slower to make, so it follows in the background.
//! Only the app's own files and listed hosts can be used, in fixed widths, so visitors cannot fill
//! the disk or make the server fetch other addresses.
use crate::{
    BoxError, Response,
    assets::etag_matches,
    empty, full,
    manifest::{Asset, ImagesConfig},
    remote::Remote,
};
use bytes::Bytes;
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use hyper::{HeaderMap, header};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use ring::digest::{SHA256, digest};
use std::{
    collections::{HashMap, HashSet},
    io::Cursor,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering::*},
    },
    time::{Duration, SystemTime},
};
use tokio::sync::Semaphore;

/// Keep in step with packages/ferrojs/src/index.js.
const WIDTHS: [u32; 10] = [160, 320, 480, 640, 828, 1080, 1280, 1600, 1920, 2560];
/// How long a picture from another website is used before asking for it again.
const REMOTE_AGE: Duration = Duration::from_secs(24 * 60 * 60);
/// Disk space for pictures from other websites. The oldest are deleted first.
const REMOTE_SPACE: u64 = 1024 * 1024 * 1024;
const CLEAN_EVERY: u64 = REMOTE_SPACE / 10;
/// AVIF copies that may wait to be made.
const MAX_WAITING: usize = 1000;

/// A picture to convert.
#[derive(Clone)]
pub struct Source {
    path: PathBuf,
    /// Changes with the content.
    id: String,
    cache_control: &'static str,
    /// Where its copies are kept.
    folder: PathBuf,
}

pub struct Images {
    dist: PathBuf,
    cache: PathBuf,
    config: ImagesConfig,
    pub remote: Remote,
    /// Content ids of pictures from other websites, by address.
    known: moka::sync::Cache<String, String>,
    /// Bytes saved from other websites since the last clean-up.
    unchecked: AtomicU64,
    /// Work being done now, so that many visitors cause it once.
    running: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Converting needs much CPU and memory, so only a few run at once.
    slots: Arc<Semaphore>,
    waiting: Mutex<HashSet<PathBuf>>,
    background: Semaphore,
}

fn hash(data: &[u8]) -> String {
    let first: [u8; 16] = digest(&SHA256, data).as_ref()[..16].try_into().unwrap();
    format!("{:032x}", u128::from_be_bytes(first))
}

/// Written under another name first, so that nobody reads half a picture.
async fn save(file: &Path, data: &[u8]) {
    let part = file.with_extension(format!("{}.part", std::process::id()));
    let saved = async {
        tokio::fs::create_dir_all(file.parent().unwrap_or(file)).await?;
        tokio::fs::write(&part, data).await?;
        tokio::fs::rename(&part, file).await
    };
    if let Err(error) = saved.await {
        tracing::warn!(%error, "could not save a picture; it will be made again next time");
    }
}

impl Images {
    pub fn new(dist: &Path, config: ImagesConfig) -> Result<Self, BoxError> {
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        Ok(Self {
            dist: dist.to_owned(),
            // Next to the build, so that the next build does not start over.
            cache: dist.parent().unwrap_or(dist).join("cache/images"),
            remote: Remote::new(&config.remote)?,
            config,
            known: moka::sync::Cache::builder().max_capacity(10_000).time_to_live(REMOTE_AGE).build(),
            unchecked: AtomicU64::new(CLEAN_EVERY),
            running: Default::default(),
            slots: Arc::new(Semaphore::new((cores / 2).max(1))),
            waiting: Default::default(),
            background: Semaphore::new(1),
        })
    }

    /// Reads `src` and `w` from the query. `None` when they are not valid.
    pub fn parse(query: &str) -> Option<(String, u32)> {
        let get = |name: &str| query.split('&').find_map(|p| p.strip_prefix(name)?.strip_prefix('='));
        let src = percent_encoding::percent_decode_str(get("src")?).decode_utf8().ok()?;
        let width = get("w")?.parse().ok().filter(|w| WIDTHS.contains(w))?;
        Some((src.into_owned(), width))
    }

    /// One of the app's own files, if it is a picture that can be converted.
    pub fn local(&self, asset: &Asset) -> Option<Source> {
        matches!(&*asset.content_type, "image/jpeg" | "image/png" | "image/webp").then(|| Source {
            path: self.dist.join(&asset.file),
            id: asset.etag.trim_matches('"').to_owned(),
            cache_control: if asset.immutable {
                "public, max-age=31536000, immutable"
            } else {
                "public, max-age=0, must-revalidate"
            },
            folder: self.cache.clone(),
        })
    }

    /// A picture from another website. Check `remote.allows` first.
    pub async fn web(&self, url: &str) -> Result<Source, BoxError> {
        let folder = self.cache.join("remote");
        let path = folder.join(hash(url.as_bytes()));
        let source =
            |id| Source { path: path.clone(), id, cache_control: "public, max-age=3600", folder: folder.clone() };
        self.once(&path.to_string_lossy(), async {
            if let (Some(id), true) = (self.known.get(url), tokio::fs::try_exists(&path).await?) {
                return Ok(source(id));
            }
            let saved = tokio::fs::metadata(&path).await.ok().and_then(|m| m.modified().ok());
            let is_new = saved.is_some_and(|at| SystemTime::now().duration_since(at).is_ok_and(|age| age < REMOTE_AGE));
            let bytes = if is_new {
                tokio::fs::read(&path).await?.into()
            } else {
                match self.remote.fetch(url).await {
                    Ok(bytes) => {
                        save(&path, &bytes).await;
                        self.saved_remote(bytes.len(), &folder);
                        bytes
                    }
                    Err(error) if saved.is_some() => {
                        tracing::warn!(url, %error, "could not fetch a picture again; using the old one");
                        tokio::fs::read(&path).await?.into()
                    }
                    Err(error) => return Err(error),
                }
            };
            let id = hash(&bytes);
            self.known.insert(url.to_owned(), id.clone());
            Ok(source(id))
        })
        .await
    }

    /// Keeps the space for other websites' pictures within its limit.
    fn saved_remote(&self, bytes: usize, folder: &Path) {
        if self.unchecked.fetch_add(bytes as u64, SeqCst) + (bytes as u64) < CLEAN_EVERY {
            return;
        }
        self.unchecked.store(0, SeqCst);
        let folder = folder.to_owned();
        tokio::task::spawn_blocking(move || {
            if let Err(error) = make_room(&folder, REMOTE_SPACE) {
                tracing::warn!(%error, "could not delete old pictures");
            }
        });
    }

    /// `Ok(None)` means: send the original.
    pub async fn serve(
        self: &Arc<Self>,
        source: &Source,
        width: u32,
        request: &HeaderMap,
    ) -> Result<Option<Response>, BoxError> {
        let accept = request.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or("");
        if !accept.contains("image/webp") {
            return Ok(None);
        }
        let name = format!("{}-{width}-{}", source.id, self.config.quality);
        let mut cache_control = source.cache_control;
        if self.config.avif && accept.contains("image/avif") {
            match tokio::fs::read(source.folder.join(format!("{name}.avif"))).await {
                Ok(bytes) if !bytes.is_empty() => {
                    return respond(bytes.into(), "image/avif", &format!("\"{name}-a\""), cache_control, request)
                        .map(Some);
                }
                Ok(_) => {}
                Err(_) => {
                    // Browsers should ask again soon, when the smaller one is ready.
                    cache_control = "public, max-age=60";
                    self.make_avif_later(source.clone(), width, name.clone());
                }
            }
        }
        let bytes = self.webp(source, width, &name).await?;
        // An empty file records that the original is already the best choice.
        if bytes.is_empty() {
            return Ok(None);
        }
        respond(bytes, "image/webp", &format!("\"{name}\""), cache_control, request).map(Some)
    }

    /// Runs `work` for one caller at a time per name. The others then find its result.
    async fn once<T>(&self, name: &str, work: impl Future<Output = Result<T, BoxError>>) -> Result<T, BoxError> {
        let turn = self.running.lock().unwrap().entry(name.to_owned()).or_default().clone();
        let guard = turn.lock().await;
        let result = work.await;
        drop(guard);
        self.running.lock().unwrap().remove(name);
        result
    }

    async fn webp(&self, source: &Source, width: u32, name: &str) -> Result<Bytes, BoxError> {
        let file = source.folder.join(format!("{name}.webp"));
        if let Ok(bytes) = tokio::fs::read(&file).await {
            return Ok(bytes.into());
        }
        self.once(name, async {
            if let Ok(bytes) = tokio::fs::read(&file).await {
                return Ok(bytes.into());
            }
            let _slot = self.slots.acquire().await?;
            let original = tokio::fs::read(&source.path).await?;
            let quality = self.config.quality as f32;
            let small = tokio::task::spawn_blocking(move || {
                if is_animated(&original) {
                    return Ok(vec![]);
                }
                let new = Picture::open(&original, width)?.webp(quality)?;
                Ok::<_, BoxError>(if new.len() < original.len() { new } else { vec![] })
            })
            .await??;
            save(&file, &small).await;
            Ok(small.into())
        })
        .await
    }

    fn make_avif_later(self: &Arc<Self>, source: Source, width: u32, name: String) {
        let file = source.folder.join(format!("{name}.avif"));
        {
            let mut waiting = self.waiting.lock().unwrap();
            if waiting.len() >= MAX_WAITING || !waiting.insert(file.clone()) {
                return;
            }
        }
        let images = self.clone();
        tokio::spawn(async move {
            let Ok(_turn) = images.background.acquire().await else { return };
            if let Err(error) = images.avif(&source, width, &name).await {
                tracing::debug!(%error, name, "could not make an AVIF picture");
            }
            images.waiting.lock().unwrap().remove(&file);
        });
    }

    /// Saves an AVIF copy, or an empty file when WebP or the original is the better choice.
    async fn avif(&self, source: &Source, width: u32, name: &str) -> Result<(), BoxError> {
        let file = source.folder.join(format!("{name}.avif"));
        if tokio::fs::try_exists(&file).await? {
            return Ok(());
        }
        let webp = self.webp(source, width, name).await?.len();
        let original = tokio::fs::read(&source.path).await?;
        let quality = self.config.quality as f32;
        let small = tokio::task::spawn_blocking(move || {
            let limit = if webp == 0 { original.len() } else { webp };
            if is_animated(&original) {
                return Ok(vec![]);
            }
            let new = Picture::open(&original, width)?.avif(quality)?;
            Ok::<_, BoxError>(new.filter(|new| new.len() < limit).unwrap_or_default())
        })
        .await??;
        save(&file, &small).await;
        Ok(())
    }

    /// Makes copies ahead of the first visitor, until `limit` has passed. Returns how many are ready.
    pub async fn prepare(self: &Arc<Self>, list: Vec<(Source, u32)>, limit: Duration) -> usize {
        let deadline = tokio::time::Instant::now() + limit;
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        let turns = Arc::new(Semaphore::new(cores));
        let mut ready = 0;
        for avif in [false, true] {
            let mut jobs = tokio::task::JoinSet::new();
            for (source, width) in list.iter().filter(|_| !avif || self.config.avif).cloned() {
                let (images, turns) = (self.clone(), turns.clone());
                jobs.spawn(async move {
                    let _turn = turns.acquire_owned().await.ok()?;
                    if tokio::time::Instant::now() >= deadline {
                        return None;
                    }
                    let name = format!("{}-{width}-{}", source.id, images.config.quality);
                    let done = if avif {
                        images.avif(&source, width, &name).await
                    } else {
                        images.webp(&source, width, &name).await.map(drop)
                    };
                    done.map_err(
                        |error| tracing::warn!(file = %source.path.display(), %error, "could not convert a picture"),
                    )
                    .ok()
                });
            }
            while let Some(done) = jobs.join_next().await {
                ready += matches!(done, Ok(Some(()))) as usize;
            }
        }
        ready
    }
}

fn respond(
    bytes: Bytes,
    kind: &str,
    etag: &str,
    cache_control: &str,
    request: &HeaderMap,
) -> Result<Response, BoxError> {
    let response = hyper::Response::builder()
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::VARY, "accept");
    if etag_matches(request, etag) {
        return Ok(response.status(304).body(empty())?);
    }
    let response = response.header(header::CONTENT_TYPE, kind).header(header::CONTENT_LENGTH, bytes.len());
    Ok(response.body(full(bytes))?)
}

/// Deletes the oldest files until the folder is well below `limit`.
fn make_room(folder: &Path, limit: u64) -> std::io::Result<()> {
    let mut files = vec![];
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let about = entry.metadata()?;
        files.push((about.modified()?, about.len(), entry.path()));
    }
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total <= limit {
        return Ok(());
    }
    files.sort();
    for (_, size, path) in files {
        if total <= limit / 5 * 4 {
            break;
        }
        std::fs::remove_file(path)?;
        total -= size;
    }
    Ok(())
}

/// Converting would keep only the first moment.
fn is_animated(file: &[u8]) -> bool {
    let webp =
        file.starts_with(b"RIFF") && file.get(12..16) == Some(b"VP8X") && file.get(20).is_some_and(|f| f & 2 != 0);
    let png = || {
        let until = file.windows(4).position(|w| w == b"IDAT").unwrap_or(0);
        file[..until].windows(4).any(|w| w == b"acTL")
    };
    webp || (file.starts_with(b"\x89PNG") && png())
}

struct Picture {
    pixels: DynamicImage,
    is_png: bool,
    profile: Option<Vec<u8>>,
}

impl Picture {
    /// Decodes a file, turned the right way up and at most `width` wide.
    fn open(original: &[u8], width: u32) -> Result<Self, BoxError> {
        let mut reader = ImageReader::new(Cursor::new(original)).with_guessed_format()?;
        let is_png = reader.format() == Some(ImageFormat::Png);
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
        let mut pixels = if picture.color().has_alpha() {
            DynamicImage::ImageRgba8(picture.into_rgba8())
        } else {
            DynamicImage::ImageRgb8(picture.into_rgb8())
        };
        if pixels.width() > width {
            let height = (pixels.height() as u64 * width as u64).div_ceil(pixels.width() as u64) as u32;
            let mut small = DynamicImage::new(width, height, pixels.color());
            let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
            Resizer::new().resize(&pixels, &mut small, &options)?;
            pixels = small;
        }
        Ok(Self { pixels, is_png, profile })
    }

    fn webp(&self, quality: f32) -> Result<Vec<u8>, BoxError> {
        let picture = &self.pixels;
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
        let best = if self.is_png {
            // Usually a logo, drawing or screenshot, where lossy compression is easy to see.
            let (exact, lossy) = (encode(true, 75.0)?, encode(false, quality.max(90.0))?);
            if exact.len() <= lossy.len() { exact } else { lossy }
        } else {
            encode(false, quality)?
        };
        Ok(match &self.profile {
            Some(profile) => with_profile(&best, profile, picture),
            None => best,
        })
    }

    /// `None` when AVIF could look worse: drawings, see-through pictures and wide colour.
    fn avif(&self, quality: f32) -> Result<Option<Vec<u8>>, BoxError> {
        let has = |text: &[u8]| self.profile.as_ref().is_some_and(|p| p.windows(text.len()).any(|w| w == text));
        // shortcut: the encoder cannot store a profile, so phone photos stay WebP. Upgrade when ravif can.
        let is_usual = self.profile.is_none() || has(b"sRGB") || has(b"s\0R\0G\0B");
        let (DynamicImage::ImageRgb8(pixels), false, true) = (&self.pixels, self.is_png, is_usual) else {
            return Ok(None);
        };
        let pixels_rgb: Vec<ravif::RGB8> = pixels.pixels().map(|p| ravif::RGB8::new(p[0], p[1], p[2])).collect();
        let picture = ravif::Img::new(&pixels_rgb[..], pixels.width() as usize, pixels.height() as usize);
        let made = ravif::Encoder::new().with_quality(quality).with_speed(9).encode_rgb(picture)?;
        Ok(Some(made.avif_file))
    }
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

    fn webp(original: &[u8], width: u32) -> Result<Vec<u8>, BoxError> {
        Picture::open(original, width)?.webp(92.0)
    }

    #[test]
    fn avif_only_where_it_looks_the_same() {
        let avif = |file: &[u8]| Picture::open(file, 320).unwrap().avif(92.0).unwrap();
        let plain = jpeg(&photo(400, 300), None);
        let made = avif(&plain).unwrap();
        assert_eq!(&made[4..12], b"ftypavif");
        assert!(made.len() < webp(&plain, 320).unwrap().len());
        assert!(avif(&jpeg(&photo(400, 300), Some(b"IEC61966-2.1 sRGB"))).is_some());
        assert!(avif(&jpeg(&photo(400, 300), Some(b"Display P3"))).is_none());
        let mut png = vec![];
        DynamicImage::from(photo(40, 30)).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        assert!(avif(&png).is_none());
    }

    #[test]
    fn moving_pictures_are_recognized() {
        assert!(is_animated(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\x02rest"));
        assert!(!is_animated(b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\x20rest"));
        assert!(is_animated(b"\x89PNG....acTL....IDAT"));
        assert!(!is_animated(b"\x89PNG....IDAT..acTL"));
    }

    #[test]
    fn old_files_make_room() {
        let folder = std::env::temp_dir().join(format!("ferro-room-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for i in 0..10u64 {
            let file = std::fs::File::create(folder.join(i.to_string())).unwrap();
            file.set_len(100).unwrap();
            file.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(i)).unwrap();
        }
        make_room(&folder, 1000).unwrap();
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 10);
        make_room(&folder, 500).unwrap();
        let mut left: Vec<_> = std::fs::read_dir(&folder).unwrap().map(|e| e.unwrap().file_name()).collect();
        left.sort();
        assert_eq!(left, ["6", "7", "8", "9"]);
        std::fs::remove_dir_all(&folder).unwrap();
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
        let same_size = webp(&original, 1280).unwrap();
        let db = similarity(&image::load_from_memory(&same_size).unwrap().into_rgb8(), &source);
        assert!(db > 35.0, "quality dropped to {db:.1} dB");
        assert!(same_size.len() < original.len(), "{} -> {}", original.len(), same_size.len());
        let small = image::load_from_memory(&webp(&original, 320).unwrap()).unwrap();
        assert_eq!((small.width(), small.height()), (320, 240));
    }

    #[test]
    fn drawings_stay_exact_and_see_through() {
        let drawing = RgbaImage::from_fn(300, 200, |x, _| if x < 150 { [200, 0, 0, 255] } else { [0, 0, 0, 0] }.into());
        let mut png = vec![];
        DynamicImage::from(drawing.clone()).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let made = image::load_from_memory(&webp(&png, 640).unwrap()).unwrap().into_rgba8();
        for (a, b) in made.pixels().zip(drawing.pixels()) {
            assert!(a == b || (a[3] == 0 && b[3] == 0));
        }
    }

    #[test]
    fn colour_profiles_are_kept() {
        let profile = b"pretend this is Display P3!".to_vec();
        let made = webp(&jpeg(&photo(400, 300), Some(&profile)), 320).unwrap();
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
        assert!(webp(b"not a picture", 320).is_err());
    }
}
