//! In-memory cache for rendered responses.
//!
//! Tags are version counters. An entry remembers each tag's version from the moment
//! its render *started*, so data changed during a render can never be cached as fresh.
//! With Redis (see shared.rs), several machines share entries and versions.
use crate::{manifest::CachePolicy, shared::Shared};
use bytes::Bytes;
use futures_util::{
    FutureExt,
    future::{BoxFuture, Shared as SharedFuture},
};
use moka::sync::Cache;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    hash::{DefaultHasher, Hash, Hasher},
    sync::{Arc, Mutex, RwLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub type Versions = Vec<(String, u64)>;
type Pending = SharedFuture<BoxFuture<'static, Result<(Arc<Entry>, Outcome), u16>>>;

/// Responses above this size are served but not stored.
const MAX_ENTRY: usize = 10 * 1024 * 1024;

#[derive(Debug)]
pub struct Rendered {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Bytes,
}

pub struct Entry {
    pub rendered: Rendered,
    pub gzip: Option<Bytes>,
    pub etag: String,
    stored: Instant,
    max_age: Duration,
    stale: Duration,
    versions: Versions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Hit,
    Stale,
    Miss,
}

pub struct HtmlCache {
    entries: Cache<String, Arc<Entry>>,
    // shortcut: versions of invalidated tags are kept until restart; prune if apps invalidate millions of distinct tags
    versions: RwLock<HashMap<String, u64>>,
    pending: Mutex<HashMap<String, (Versions, Pending)>>,
    shared: Option<Shared>,
}

impl HtmlCache {
    pub fn new(max_bytes: u64, shared: Option<Shared>) -> Arc<Self> {
        let entries = Cache::builder()
            .max_capacity(max_bytes)
            .weigher(|k: &String, e: &Arc<Entry>| {
                (k.len() + e.rendered.body.len() + e.gzip.as_ref().map_or(0, Bytes::len) + 512)
                    .try_into()
                    .unwrap_or(u32::MAX)
            })
            .build();
        let cache = Arc::new(Self { entries, versions: Default::default(), pending: Default::default(), shared });
        if cache.shared.is_some() {
            tokio::spawn(cache.clone().follow());
        }
        cache
    }

    /// Learns once a second what other machines invalidated.
    async fn follow(self: Arc<Self>) {
        let Some(shared) = &self.shared else { return };
        // Starts with everything known, so that nothing can fall between a lookup and the first check.
        let mut seen = 0;
        let mut working = true;
        loop {
            match shared.news(seen).await {
                Ok(news) => {
                    if !working {
                        tracing::info!("the shared cache works again");
                    }
                    working = true;
                    seen = news.iter().map(|(_, version)| *version).fold(seen, u64::max);
                    self.learn(&news);
                }
                Err(error) => {
                    if working {
                        tracing::warn!(%error, "cannot reach the shared cache; this machine uses its own until it is back");
                    }
                    working = false;
                }
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    pub async fn invalidate(&self, tags: Vec<String>) {
        let shared = match &self.shared {
            Some(shared) => shared.invalidate(&tags).await.ok(),
            None => None,
        };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_micros() as u64);
        let mut versions = self.versions.write().unwrap();
        for tag in tags {
            let version = versions.entry(tag).or_default();
            *version = (*version).max(shared.unwrap_or_else(|| now.max(*version + 1)));
        }
    }

    fn learn(&self, news: &Versions) {
        let mut versions = self.versions.write().unwrap();
        for (tag, version) in news.iter().filter(|(_, version)| *version > 0) {
            let known = versions.entry(tag.clone()).or_default();
            *known = (*known).max(*version);
        }
    }

    fn snapshot(&self, tags: &[String]) -> Versions {
        let versions = self.versions.read().unwrap();
        tags.iter().map(|t| (t.clone(), versions.get(t).copied().unwrap_or(0))).collect()
    }

    fn is_current(&self, seen: &Versions) -> bool {
        let versions = self.versions.read().unwrap();
        seen.iter().all(|(t, v)| versions.get(t).copied().unwrap_or(0) == *v)
    }

    /// An entry in this machine's memory that may be used.
    fn local(&self, key: &str) -> Option<(Arc<Entry>, Outcome)> {
        let entry = self.entries.get(key)?;
        if !self.is_current(&entry.versions) {
            return None;
        }
        let age = entry.stored.elapsed();
        if age < entry.max_age {
            Some((entry, Outcome::Hit))
        } else if age < entry.max_age + entry.stale {
            Some((entry, Outcome::Stale))
        } else {
            None
        }
    }

    /// A fresh entry another machine saved, and the tag versions to use for a new one.
    async fn remote(&self, key: &str, tags: &[String]) -> (Option<Arc<Entry>>, Versions) {
        let Some(shared) = &self.shared else { return (None, self.snapshot(tags)) };
        let Ok((bytes, versions)) = shared.get(key, tags).await else { return (None, self.snapshot(tags)) };
        self.learn(&versions);
        let versions = self.snapshot(tags);
        let Some(saved) = bytes.and_then(|b| Saved::decode(b.into())) else { return (None, versions) };
        let age = Duration::from_millis(unix_ms().saturating_sub(saved.head.stored));
        if saved.head.versions != versions || age.as_secs() >= saved.head.policy.max_age {
            return (None, versions);
        }
        let mut entry = Entry::new(saved.rendered, &saved.head.policy, versions.clone()).await;
        entry.stored = entry.stored.checked_sub(age).unwrap_or(entry.stored);
        let entry = Arc::new(entry);
        self.entries.insert(key.to_owned(), entry.clone());
        (Some(entry), versions)
    }

    /// For data: a saved value, and the tag versions that a new value must be saved with.
    pub async fn find(&self, key: &str, tags: &[String]) -> (Option<(Arc<Entry>, Outcome)>, Versions) {
        if let Some(found) = self.local(key) {
            return (Some(found), self.snapshot(tags));
        }
        let (entry, versions) = self.remote(key, tags).await;
        (entry.map(|e| (e, Outcome::Hit)), versions)
    }

    /// Returns a cached response, or runs `render` once however many requests are waiting.
    pub async fn get_or_render<F>(
        self: &Arc<Self>,
        key: String,
        policy: &CachePolicy,
        tags: Vec<String>,
        render: F,
    ) -> Result<(Arc<Entry>, Outcome), u16>
    where
        F: FnOnce() -> BoxFuture<'static, Result<Rendered, u16>> + Send + 'static,
    {
        match self.local(&key) {
            Some((entry, Outcome::Stale)) => {
                // Refresh in the background; a failed refresh keeps the old entry.
                drop(self.start(key, policy, tags, render));
                Ok((entry, Outcome::Stale))
            }
            Some(found) => Ok(found),
            None => self.start(key, policy, tags, render).await,
        }
    }

    fn start<F>(self: &Arc<Self>, key: String, policy: &CachePolicy, tags: Vec<String>, render: F) -> Pending
    where
        F: FnOnce() -> BoxFuture<'static, Result<Rendered, u16>> + Send + 'static,
    {
        let mut pending = self.pending.lock().unwrap();
        if let Some((seen, running)) = pending.get(&key) {
            // Never join a render that began before the latest invalidation.
            if self.is_current(seen) {
                return running.clone();
            }
        }
        let versions = self.snapshot(&tags);
        let (cache, policy) = (self.clone(), policy.clone());
        let (task_key, seen) = (key.clone(), versions.clone());
        // Spawned so that a disconnecting client cannot cancel a render others wait for.
        let task = tokio::spawn(async move {
            let result = match cache.remote(&task_key, &tags).await {
                (Some(entry), _) => Ok((entry, Outcome::Hit)),
                (None, versions) => match render().await {
                    Ok(rendered) => Ok((cache.store(&task_key, &policy, versions, rendered).await, Outcome::Miss)),
                    Err(status) => Err(status),
                },
            };
            let mut pending = cache.pending.lock().unwrap();
            if pending.get(&task_key).is_some_and(|(v, _)| *v == seen) {
                pending.remove(&task_key);
            }
            result
        });
        let shared = async move { task.await.unwrap_or(Err(500)) }.boxed().shared();
        pending.insert(key, (versions, shared.clone()));
        shared
    }

    pub async fn store(
        &self,
        key: &str,
        policy: &CachePolicy,
        versions: Versions,
        mut rendered: Rendered,
    ) -> Arc<Entry> {
        // This response is shared between visitors, so it must never carry a cookie.
        let before = rendered.headers.len();
        rendered.headers.retain(|(name, _)| !name.eq_ignore_ascii_case("set-cookie"));
        if rendered.headers.len() != before {
            tracing::warn!(key, "dropped Set-Cookie from a cached response; use render = \"dynamic\"");
        }
        let private = rendered
            .headers
            .iter()
            .any(|(n, v)| n.eq_ignore_ascii_case("cache-control") && (v.contains("no-store") || v.contains("private")));
        let storable = !private && rendered.status < 500 && rendered.body.len() <= MAX_ENTRY;
        let entry = Arc::new(Entry::new(rendered, policy, versions).await);
        // A render that began before an invalidation must not replace a newer one.
        if storable && self.is_current(&entry.versions) {
            self.entries.insert(key.to_owned(), entry.clone());
            if let (Some(shared), true) = (&self.shared, policy.max_age > 0) {
                // A failure is already reported by `follow`, and only costs another render.
                let _ = shared.set(key, Saved::encode(&entry.rendered, policy, &entry.versions), policy.max_age).await;
            }
        }
        entry
    }
}

impl Entry {
    async fn new(rendered: Rendered, policy: &CachePolicy, versions: Versions) -> Self {
        let content_type = rendered.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case("content-type"));
        let gzip = if rendered.body.len() > 1024 && content_type.is_some_and(|(_, v)| compressible_type(v)) {
            let body = rendered.body.clone();
            tokio::task::spawn_blocking(move || gzip(&body)).await.ok()
        } else {
            None
        };
        let mut hash = DefaultHasher::new();
        rendered.body.hash(&mut hash);
        Self {
            etag: format!("W/\"{:016x}\"", hash.finish()),
            gzip,
            rendered,
            stored: Instant::now(),
            max_age: Duration::from_secs(policy.max_age),
            stale: Duration::from_secs(policy.stale_while_revalidate),
            versions,
        }
    }
}

fn unix_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// An entry as stored in Redis: one line of JSON, then the body.
struct Saved {
    head: SavedHead,
    rendered: Rendered,
}

#[derive(Serialize, Deserialize)]
struct SavedHead {
    status: u16,
    headers: Vec<(String, String)>,
    versions: Versions,
    policy: CachePolicy,
    stored: u64,
}

impl Saved {
    fn encode(rendered: &Rendered, policy: &CachePolicy, versions: &Versions) -> Vec<u8> {
        let head = SavedHead {
            status: rendered.status,
            headers: rendered.headers.clone(),
            versions: versions.clone(),
            policy: policy.clone(),
            stored: unix_ms(),
        };
        let mut out = serde_json::to_vec(&head).expect("plain data");
        out.push(b'\n');
        out.extend_from_slice(&rendered.body);
        out
    }

    fn decode(bytes: Bytes) -> Option<Self> {
        let (head, body) = split_line(bytes)?;
        let head: SavedHead = serde_json::from_slice(&head).ok()?;
        let rendered = Rendered { status: head.status, headers: head.headers.clone(), body };
        Some(Self { head, rendered })
    }
}

/// Splits "one line of JSON, then raw bytes". JSON never contains a raw line break.
pub fn split_line(mut bytes: Bytes) -> Option<(Bytes, Bytes)> {
    let at = bytes.iter().position(|b| *b == b'\n')?;
    let head = bytes.split_to(at);
    Some((head, bytes.slice(1..)))
}

pub fn compressible_type(content_type: &str) -> bool {
    let t = content_type.split(';').next().unwrap_or("").trim();
    (t.starts_with("text/") && t != "text/event-stream")
        || matches!(t, "application/json" | "application/javascript" | "application/xml" | "image/svg+xml")
}

fn gzip(data: &[u8]) -> Bytes {
    use std::io::Write;
    let mut e = flate2::write::GzEncoder::new(Vec::with_capacity(data.len() / 3), flate2::Compression::new(6));
    e.write_all(data).and_then(|_| e.finish()).expect("writing to a Vec cannot fail").into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering::SeqCst};

    struct Fixture {
        cache: Arc<HtmlCache>,
        renders: Arc<AtomicU32>,
    }

    impl Fixture {
        fn new() -> Self {
            Self { cache: HtmlCache::new(1 << 20, None), renders: Default::default() }
        }
        async fn get(&self, max_age: u64, stale: u64, result: Result<u16, u16>) -> Result<(String, Outcome), u16> {
            let policy = CachePolicy { max_age, stale_while_revalidate: stale, ..Default::default() };
            let renders = self.renders.clone();
            let render = move || {
                async move {
                    let n = renders.fetch_add(1, SeqCst) + 1;
                    tokio::time::sleep(Duration::from_millis(30)).await;
                    result.map(|status| Rendered {
                        status,
                        headers: vec![("set-cookie".into(), "secret=1".into())],
                        body: format!("render {n}").into(),
                    })
                }
                .boxed()
            };
            let (entry, outcome) = self.cache.get_or_render("k".into(), &policy, vec!["posts".into()], render).await?;
            assert!(entry.rendered.headers.is_empty(), "cookies must never be shared");
            Ok((String::from_utf8(entry.rendered.body.to_vec()).unwrap(), outcome))
        }
    }

    #[tokio::test]
    async fn concurrent_misses_render_once() {
        let f = Fixture::new();
        let all = futures_util::future::join_all((0..200).map(|_| f.get(60, 0, Ok(200)))).await;
        assert!(all.iter().all(|r| r.as_ref().unwrap().0 == "render 1"));
        assert_eq!(f.renders.load(SeqCst), 1);
        assert_eq!(f.get(60, 0, Ok(200)).await.unwrap().1, Outcome::Hit);
    }

    #[tokio::test]
    async fn stale_is_served_while_refreshing_and_survives_failure() {
        let f = Fixture::new();
        f.get(0, 60, Ok(200)).await.unwrap();
        assert_eq!(f.get(0, 60, Err(502)).await.unwrap(), ("render 1".into(), Outcome::Stale));
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(f.get(0, 60, Ok(200)).await.unwrap(), ("render 1".into(), Outcome::Stale));
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(f.get(0, 60, Ok(200)).await.unwrap().0, "render 3");
    }

    #[tokio::test]
    async fn invalidation_during_a_render_forces_another() {
        let f = Fixture::new();
        let (old, new) = tokio::join!(f.get(60, 60, Ok(200)), async {
            tokio::time::sleep(Duration::from_millis(10)).await;
            f.cache.invalidate(vec!["posts".to_owned()]).await;
            f.get(60, 60, Ok(200)).await
        });
        assert_eq!(old.unwrap().0, "render 1");
        assert_eq!(new.unwrap(), ("render 2".into(), Outcome::Miss));
        assert_eq!(f.get(60, 60, Ok(200)).await.unwrap(), ("render 2".into(), Outcome::Hit));
    }

    #[tokio::test]
    async fn errors_are_not_cached() {
        let f = Fixture::new();
        assert_eq!(f.get(60, 0, Err(502)).await, Err(502));
        assert_eq!(f.get(60, 0, Ok(500)).await.unwrap().1, Outcome::Miss);
        assert_eq!(f.get(60, 0, Ok(200)).await.unwrap(), ("render 3".into(), Outcome::Miss));
    }
}
