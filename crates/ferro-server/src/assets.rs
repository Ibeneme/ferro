//! Serves files listed in the manifest. Paths never come from the request itself,
//! so there is nothing to traverse.
use crate::{Response, empty, full, manifest::Asset, worker::StreamBody};
use bytes::Bytes;
use futures_util::stream;
use http_body_util::BodyExt;
use hyper::{HeaderMap, header};
use std::{
    collections::HashMap,
    io,
    path::{Path, PathBuf},
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

/// Files up to this size are kept in memory, until `MAX_TOTAL` is reached.
const MAX_FILE: u64 = 256 * 1024;
const MAX_TOTAL: usize = 128 * 1024 * 1024;

pub struct Assets {
    dist: PathBuf,
    memory: HashMap<PathBuf, Bytes>,
}

pub fn accepts(headers: &HeaderMap, encoding: &str) -> bool {
    headers.get_all(header::ACCEPT_ENCODING).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(',')).any(
        |item| {
            let mut parts = item.split(';').map(str::trim);
            parts.next().is_some_and(|name| name.eq_ignore_ascii_case(encoding))
                && !parts.any(|p| p.strip_prefix("q=").and_then(|q| q.parse::<f32>().ok()) == Some(0.0))
        },
    )
}

pub fn etag_matches(headers: &HeaderMap, etag: &str) -> bool {
    let strong = etag.trim_start_matches("W/");
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').map(str::trim).any(|tag| tag == "*" || tag.trim_start_matches("W/") == strong))
}

impl Assets {
    pub fn load<'a>(dist: &Path, assets: impl Iterator<Item = &'a Asset>) -> io::Result<Self> {
        let (mut memory, mut total) = (HashMap::new(), 0);
        for asset in assets {
            let suffixes: &[&str] = if asset.compressed { &["", ".br", ".gz"] } else { &[""] };
            for suffix in suffixes {
                let path = dist.join(format!("{}{suffix}", asset.file));
                let len = std::fs::metadata(&path)
                    .map_err(|e| io::Error::new(e.kind(), format!("{}: {e}. Run the build again", path.display())))?
                    .len();
                if len <= MAX_FILE && total + len as usize <= MAX_TOTAL {
                    total += len as usize;
                    memory.insert(path.clone(), std::fs::read(&path)?.into());
                }
            }
        }
        Ok(Self { dist: dist.to_owned(), memory })
    }

    pub async fn serve(&self, asset: &Asset, status: u16, request: &HeaderMap) -> io::Result<Response> {
        let cache_control =
            if asset.immutable { "public, max-age=31536000, immutable" } else { "public, max-age=0, must-revalidate" };
        let mut response = hyper::Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, &asset.content_type)
            .header(header::ETAG, &asset.etag)
            .header(header::CACHE_CONTROL, cache_control);
        if asset.compressed {
            response = response.header(header::VARY, "accept-encoding");
        }
        // Also with 304, or browsers would replace it with the general one.
        if let Some(policy) = &asset.policy {
            response = response.header(header::CONTENT_SECURITY_POLICY, policy);
        }
        if status == 200 && etag_matches(request, &asset.etag) {
            return Ok(response.status(304).body(empty()).unwrap());
        }
        let encoding = match asset.compressed {
            true if accepts(request, "br") => Some(("br", ".br")),
            true if accepts(request, "gzip") => Some(("gzip", ".gz")),
            _ => None,
        };
        if let Some((name, _)) = encoding {
            response = response.header(header::CONTENT_ENCODING, name);
        }
        let path = self.dist.join(format!("{}{}", asset.file, encoding.map_or("", |e| e.1)));
        let memory = self.memory.get(&path);
        let mut file = None;
        let size = match memory {
            Some(bytes) => bytes.len() as u64,
            None => file.insert(tokio::fs::File::open(&path).await?).metadata().await?.len(),
        };
        let (mut start, mut len) = (0, size);
        if encoding.is_none() && status == 200 {
            response = response.header(header::ACCEPT_RANGES, "bytes");
            // Safari plays video and audio only with ranges, even for small files. If-Range is not supported, so ignore the range then.
            if let (Some(range), None) = (request.get(header::RANGE), request.get(header::IF_RANGE)) {
                match range.to_str().ok().and_then(|r| parse_range(r, size)) {
                    Some(Ok((from, to))) => {
                        (start, len) = (from, to - from + 1);
                        response =
                            response.status(206).header(header::CONTENT_RANGE, format!("bytes {from}-{to}/{size}"));
                    }
                    Some(Err(())) => {
                        return Ok(response
                            .status(416)
                            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                            .body(empty())
                            .unwrap());
                    }
                    None => {}
                }
            }
        }
        response = response.header(header::CONTENT_LENGTH, len);
        let Some(mut file) = file else {
            let bytes = memory.map(|m| m.slice(start as usize..(start + len) as usize)).unwrap_or_default();
            return Ok(response.body(full(bytes)).unwrap());
        };
        if start > 0 {
            file.seek(io::SeekFrom::Start(start)).await?;
        }
        let chunks = stream::unfold((file.take(len), false), |(mut file, failed)| async move {
            if failed {
                return None;
            }
            let mut buf = Vec::with_capacity(64 * 1024);
            match (&mut file).take(64 * 1024).read_to_end(&mut buf).await {
                Ok(0) => None,
                Ok(_) => Some((Ok(Bytes::from(buf)), (file, false))),
                Err(e) => Some((Err(e), (file, true))),
            }
        });
        let body = StreamBody(Box::pin(chunks)).boxed_unsync();
        Ok(response.body(body).unwrap())
    }
}

/// Parses a single `bytes=` range. `None`: not something we support, send the whole file.
/// `Some(Err)`: outside the file.
fn parse_range(value: &str, size: u64) -> Option<Result<(u64, u64), ()>> {
    let (from, to) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (from, to) = match (from.trim(), to.trim()) {
        ("", suffix) => (size.saturating_sub(suffix.parse().ok()?), size.checked_sub(1)?),
        (from, "") => (from.parse().ok()?, size.checked_sub(1)?),
        (from, to) => (from.parse().ok()?, to.parse::<u64>().ok()?.min(size.checked_sub(1)?)),
    };
    Some(if from < size && from <= to { Ok((from, to)) } else { Err(()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some(Ok((0, 9))));
        assert_eq!(parse_range("bytes=90-", 100), Some(Ok((90, 99))));
        assert_eq!(parse_range("bytes=-10", 100), Some(Ok((90, 99))));
        assert_eq!(parse_range("bytes=0-999", 100), Some(Ok((0, 99))));
        assert_eq!(parse_range("bytes=100-", 100), Some(Err(())));
        assert_eq!(parse_range("bytes=-0", 100), Some(Err(())));
        assert_eq!(parse_range("bytes=0-1,5-6", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    #[test]
    fn encodings_and_etags() {
        let mut h = HeaderMap::new();
        h.insert("accept-encoding", "gzip, br;q=0".parse().unwrap());
        assert!(accepts(&h, "gzip") && !accepts(&h, "br"));
        h.insert("if-none-match", "\"x\", W/\"abc\"".parse().unwrap());
        assert!(etag_matches(&h, "W/\"abc\"") && etag_matches(&h, "\"abc\"") && !etag_matches(&h, "\"ab\""));
    }
}
