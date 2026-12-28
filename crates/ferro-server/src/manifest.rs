//! The build manifest: everything the server needs to know about an app.
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::PathBuf};

pub const MANIFEST_VERSION: u32 = 2;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub routes: Vec<Route>,
    /// Public files and built client assets, keyed by decoded URL path.
    pub assets: HashMap<String, Asset>,
    /// Prerendered pages, keyed by decoded URL path.
    pub pages: HashMap<String, Asset>,
    pub not_found: Asset,
    /// WebSocket addresses.
    pub sockets: Vec<Route>,
    /// True when the app has "use server" functions.
    pub actions: bool,
    pub config: Config,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub id: String,
    pub segments: Vec<Segment>,
    pub mode: Mode,
    /// Middleware must see every request, so these routes always reach JavaScript.
    pub middleware: bool,
    #[serde(default)]
    pub cache: CachePolicy,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Segment {
    pub kind: SegmentKind,
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SegmentKind {
    Static,
    Param,
    CatchAll,
    OptionalCatchAll,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Static,
    Incremental,
    Dynamic,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CachePolicy {
    /// Seconds a response stays fresh.
    pub max_age: u64,
    /// Seconds after that during which the old response is served while a new one renders.
    pub stale_while_revalidate: u64,
    pub tags: Vec<String>,
    /// Query parameters that change the response. All others are ignored.
    pub query: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub file: String,
    #[serde(rename = "type")]
    pub content_type: String,
    pub etag: String,
    #[serde(default)]
    pub immutable: bool,
    /// True when `<file>.br` and `<file>.gz` exist.
    #[serde(default)]
    pub compressed: bool,
    /// The Content-Security-Policy of a page with inline scripts.
    #[serde(default)]
    pub policy: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Config {
    pub server: ServerConfig,
    pub runtime: RuntimeConfig,
    pub cache: CacheConfig,
    pub images: ImagesConfig,
    pub security: SecurityConfig,
    pub compression: bool,
    pub redirects: Vec<Redirect>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
    pub shutdown_timeout: u64,
    pub body_limit: usize,
    pub max_connections: usize,
    pub trust_proxy: bool,
    pub allowed_hosts: Vec<String>,
    pub metrics: bool,
    pub https: Option<Https>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Https {
    pub cert: PathBuf,
    pub key: PathBuf,
    /// Visitors who arrive here without HTTPS are sent to the address with it.
    pub redirect_port: Option<u16>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            host: "0.0.0.0".into(),
            port: 3000,
            shutdown_timeout: 10_000,
            body_limit: 1024 * 1024,
            max_connections: 10_000,
            trust_proxy: false,
            allowed_hosts: vec![],
            metrics: false,
            https: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct RuntimeConfig {
    /// 0 means one worker per available CPU.
    pub workers: usize,
    pub concurrency: usize,
    pub request_timeout: u64,
    pub max_pending_requests: usize,
    pub max_memory_per_worker: u64,
    pub hang_timeout: u64,
}

impl Default for RuntimeConfig {
    fn default() -> Self {
        Self {
            workers: 0,
            concurrency: 100,
            request_timeout: 30_000,
            max_pending_requests: 1000,
            max_memory_per_worker: 512 * 1024 * 1024,
            hang_timeout: 10_000,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct CacheConfig {
    pub max_size: u64,
}

impl Default for CacheConfig {
    fn default() -> Self {
        Self { max_size: 128 * 1024 * 1024 }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ImagesConfig {
    pub quality: u8,
    pub avif: bool,
    /// Hosts whose pictures may be fetched and converted.
    pub remote: Vec<String>,
}

impl Default for ImagesConfig {
    fn default() -> Self {
        Self { quality: 92, avif: true, remote: vec![] }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct SecurityConfig {
    pub csrf: bool,
    pub allowed_origins: Vec<String>,
    pub headers: HashMap<String, String>,
    pub rate_limit: Option<RateLimit>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RateLimit {
    pub window_ms: u64,
    pub max: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Redirect {
    pub segments: Vec<Segment>,
    pub destination: String,
    pub permanent: bool,
}
