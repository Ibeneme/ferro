//! The HTTP server: limits, security checks, routing, caching and dispatch to workers.
use crate::{
    Body, BoxError, Response,
    assets::{Assets, accepts, etag_matches},
    cache::{Entry, HtmlCache, Outcome, Rendered, compressible_type},
    empty, full,
    images::Images,
    ipc,
    live::Live,
    manifest::{MANIFEST_VERSION, Manifest, Mode, Redirect, Route},
    router::{Params, Router, split_path},
    shared::Shared,
    tls::Tls,
    worker::{Pool, RequestHead, Upload, WorkerBody, WorkerError},
};
use bytes::Bytes;
use futures_util::{FutureExt, SinkExt, StreamExt};
use http_body_util::BodyExt;
use hyper::{
    HeaderMap, Method, Request, StatusCode,
    body::{Body as _, Frame, Incoming},
    header::{self, HeaderName, HeaderValue},
    service::service_fn,
};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use moka::sync::Cache;
use percent_encoding::{AsciiSet, CONTROLS, utf8_percent_encode};
use std::{
    fmt::Write as _,
    io::Write as _,
    net::{IpAddr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::*},
    },
    task::{Context, Poll},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, watch},
};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{
        self, Message,
        handshake::derive_accept_key,
        protocol::{CloseFrame, Role, WebSocketConfig, frame::coding::CloseCode},
    },
};

pub struct Options {
    pub dist: PathBuf,
    pub node: PathBuf,
    pub worker: PathBuf,
    pub host: Option<String>,
    pub port: Option<u16>,
}

#[derive(Default)]
struct Metrics {
    requests: AtomicU64,
    /// Indexed by the first digit of the status code.
    statuses: [AtomicU64; 6],
    cache: [AtomicU64; 3],
}

struct App {
    manifest: Manifest,
    routes: Router<Route>,
    redirects: Router<Redirect>,
    sockets: Router<Route>,
    actions: Route,
    assets: Assets,
    images: Arc<Images>,
    cache: Arc<HtmlCache>,
    pool: Option<Arc<Pool>>,
    metrics: Metrics,
    hits: Option<Cache<IpAddr, Arc<AtomicU32>>>,
    headers: Vec<(HeaderName, HeaderValue)>,
    shutting_down: AtomicBool,
    /// Tells connections to finish. Each holds a receiver until it has ended.
    closing: watch::Sender<()>,
    request_ids: AtomicU64,
}

pub async fn run(options: Options) -> Result<(), BoxError> {
    let path = options.dist.join("manifest.json");
    let raw = std::fs::read(&path).map_err(|_| "no build was found. Run \"ferrojs build\" first")?;
    let version = serde_json::from_slice::<serde_json::Value>(&raw)?["version"].clone();
    if version != MANIFEST_VERSION {
        return Err("this build was made by a different FerroJS version. Run \"ferrojs build\" again".into());
    }
    let manifest: Manifest = serde_json::from_slice(&raw).map_err(|e| format!("{}: {e}", path.display()))?;
    let config = manifest.config.clone();
    let assets = Assets::load(
        &options.dist,
        manifest.assets.values().chain(manifest.pages.values()).chain([&manifest.not_found]),
    )?;

    let host = options.host.unwrap_or(config.server.host.clone());
    let port = options.port.unwrap_or(config.server.port);
    let tls = config.server.https.clone().map(Tls::new).transpose()?;
    let listener = TcpListener::bind((host.as_str(), port)).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse => {
            format!("port {port} is already in use. Try: ferrojs start --port {}", port.wrapping_add(1))
        }
        _ => format!("cannot listen on {host}:{port}: {e}"),
    })?;
    let address = listener.local_addr()?;
    let mut doors = vec![];
    if let Some(from) = config.server.https.as_ref().and_then(|h| h.redirect_port) {
        let listener = TcpListener::bind((host.as_str(), from)).await;
        doors.push((
            listener.map_err(|e| format!("cannot listen on {host}:{from} (server.https.redirectPort): {e}"))?,
            Door::ToHttps(address.port()),
        ));
    }
    doors.push((listener, tls.map_or(Door::Plain, Door::Https)));

    let headers = config
        .security
        .headers
        .iter()
        .map(|(k, v)| Ok((k.parse::<HeaderName>()?, v.parse::<HeaderValue>()?)))
        .collect::<Result<Vec<_>, BoxError>>()
        .map_err(|e| format!("security.headers: {e}"))?;
    let redis = std::env::var("FERRO_CACHE_URL").ok().filter(|url| !url.is_empty());
    // The error could contain the password, so it is not shown.
    let bad_url = |_| "FERRO_CACHE_URL is not a valid Redis address, such as redis://localhost:6379";
    let shared = redis.as_ref().map(|url| Shared::new(url, build_id(&raw)).map_err(bad_url)).transpose()?;
    let cache = HtmlCache::new(config.cache.max_size, shared);
    let needs_workers = manifest.actions
        || !manifest.sockets.is_empty()
        || manifest.routes.iter().any(|r| r.mode != Mode::Static || r.middleware);
    let pool = needs_workers.then(|| {
        let max_sockets = config.server.max_connections;
        Pool::start(
            config.runtime.clone(),
            options.node,
            options.worker,
            options.dist.clone(),
            cache.clone(),
            max_sockets,
        )
    });
    if let (Some(url), Some(pool), false) = (&redis, &pool, manifest.sockets.is_empty()) {
        let deliver = Arc::downgrade(pool);
        let live = Live::new(url, move |message| {
            if let Some(pool) = deliver.upgrade() {
                pool.publish(message);
            }
        });
        let _ = pool.live.set(live.map_err(bad_url)?);
    }
    let app = Arc::new(App {
        routes: Router::new(manifest.routes.iter().map(|r| (r.segments.clone(), r.clone()))),
        redirects: Router::new(config.redirects.iter().map(|r| (r.segments.clone(), r.clone()))),
        sockets: Router::new(manifest.sockets.iter().map(|r| (r.segments.clone(), r.clone()))),
        actions: Route {
            id: ACTIONS.into(),
            segments: vec![],
            mode: Mode::Dynamic,
            middleware: false,
            cache: Default::default(),
        },
        assets,
        images: Arc::new(Images::new(&options.dist, config.images.clone())?),
        cache,
        pool,
        metrics: Default::default(),
        hits: config.security.rate_limit.as_ref().map(|limit| {
            Cache::builder().max_capacity(100_000).time_to_live(Duration::from_millis(limit.window_ms)).build()
        }),
        headers,
        shutting_down: Default::default(),
        closing: watch::Sender::new(()),
        request_ids: Default::default(),
        manifest,
    });

    let scheme = if app.manifest.config.server.https.is_some() { "https" } else { "http" };
    let shown = if address.ip().is_unspecified() { "localhost".into() } else { address.ip().to_string() };
    println!("\n  FerroJS is running at {scheme}://{shown}:{}\n", address.port());
    if let Some(pool) = &app.pool {
        tracing::info!(workers = pool.size(), "starting JavaScript workers");
    }
    serve(app, doors).await
}

/// Used by `ferrojs build`. Each line of `list` is a picture as in `/_ferro/image?<line>`.
pub async fn prepare_images(dist: &Path, list: &Path) -> Result<(), BoxError> {
    let manifest: Manifest = serde_json::from_slice(&std::fs::read(dist.join("manifest.json"))?)?;
    let images = Arc::new(Images::new(dist, manifest.config.images.clone())?);
    let find = |line: &str| {
        let (src, width) = Images::parse(line)?;
        Some((images.local(manifest.assets.get(&src)?)?, width))
    };
    let wanted: Vec<_> = std::fs::read_to_string(list)?.lines().filter_map(find).collect();
    println!("{}", images.prepare(wanted, Duration::from_secs(60)).await);
    Ok(())
}

/// How visitors reach a listener. Requests carry it as an extension.
#[derive(Clone)]
enum Door {
    Plain,
    Https(Arc<Tls>),
    /// Sends everyone to HTTPS on this port.
    ToHttps(u16),
}

/// Serves one connection. When the server stops, its open requests may finish.
macro_rules! drive {
    ($connection:expr, $closing:expr) => {{
        let mut connection = std::pin::pin!($connection);
        // Errors here are visitors disconnecting.
        tokio::select! {
            _ = connection.as_mut() => {}
            _ = $closing.changed() => {
                connection.as_mut().graceful_shutdown();
                let _ = connection.await;
            }
        }
    }};
}

async fn listen(app: Arc<App>, listener: TcpListener, door: Door, connections: Arc<Semaphore>) -> BoxError {
    let mut http1 = hyper::server::conn::http1::Builder::new();
    http1.timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(15)).max_buf_size(64 * 1024);
    let mut http2 = hyper::server::conn::http2::Builder::new(TokioExecutor::new());
    http2
        .timer(TokioTimer::new())
        .keep_alive_interval(Duration::from_secs(20))
        .max_concurrent_streams(100)
        .max_header_list_size(64 * 1024);
    loop {
        // Waiting for a free slot leaves new connections in the operating system's queue.
        let permit = match connections.clone().acquire_owned().await {
            Ok(permit) => permit,
            Err(error) => return error.into(),
        };
        let (stream, peer) = match listener.accept().await {
            Ok(accepted) => accepted,
            Err(error) => {
                // Usually "too many open files"; pause instead of spinning.
                tracing::error!(%error, "could not accept a connection");
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        let _ = stream.set_nodelay(true);
        let mut closing = app.closing.subscribe();
        let (app, from) = (app.clone(), door.clone());
        let service = service_fn(move |request: Request<Incoming>| {
            let app = app.clone();
            let mut request = request.map(|body| Upload(Some(body)));
            request.extensions_mut().insert(from.clone());
            async move { Ok::<_, std::convert::Infallible>(app.respond(request, peer).await) }
        });
        let (http1, http2, door) = (http1.clone(), http2.clone(), door.clone());
        tokio::spawn(async move {
            let _permit = permit;
            let Door::Https(tls) = door else {
                return drive!(http1.serve_connection(TokioIo::new(stream), service).with_upgrades(), closing);
            };
            let Ok(Ok(stream)) = tokio::time::timeout(Duration::from_secs(10), tls.acceptor().accept(stream)).await
            else {
                return;
            };
            if stream.get_ref().1.alpn_protocol() == Some(b"h2") {
                drive!(http2.serve_connection(TokioIo::new(stream), service), closing);
            } else {
                drive!(http1.serve_connection(TokioIo::new(stream), service).with_upgrades(), closing);
            }
        });
    }
}

async fn serve(app: Arc<App>, doors: Vec<(TcpListener, Door)>) -> Result<(), BoxError> {
    let config = &app.manifest.config.server;
    let connections = Arc::new(Semaphore::new(config.max_connections));
    let mut listening = tokio::task::JoinSet::new();
    for (listener, door) in doors {
        if let Door::Https(tls) = &door {
            tokio::spawn(tls.clone().watch());
        }
        listening.spawn(listen(app.clone(), listener, door, connections.clone()));
    }
    tokio::select! {
        _ = shutdown_signal() => {}
        failed = listening.join_next() => return Err(failed.ok_or("no listener")??),
    }

    tracing::info!("shutting down");
    app.shutting_down.store(true, SeqCst);
    listening.shutdown().await;
    if let Some(pool) = &app.pool {
        pool.stop();
    }
    let limit = Duration::from_millis(config.shutdown_timeout);
    app.closing.send_replace(());
    if tokio::time::timeout(limit, app.closing.closed()).await.is_err() {
        tracing::warn!("some requests did not finish before shutdownTimeout");
    }
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
        let mut int = signal(SignalKind::interrupt()).expect("SIGINT handler");
        tokio::select! { _ = term.recv() => {}, _ = int.recv() => {} }
    }
    #[cfg(windows)]
    tokio::signal::ctrl_c().await.expect("Ctrl+C handler");
}

const ACTIONS: &str = "/_ferro/action";
/// Largest WebSocket message a visitor may send. Below `ipc::WINDOW`, or it could never be passed on.
const MAX_MESSAGE: usize = 128 * 1024;
/// A visitor who accepts nothing for this long has gone away.
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(30);

/// The same for every machine that runs the same build.
fn build_id(manifest: &[u8]) -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    manifest.hash(&mut hash);
    format!("{:016x}", hash.finish())
}

/// Carries messages between a visitor and a worker until one of them ends it.
async fn run_socket(
    mut socket: WebSocketStream<TokioIo<hyper::upgrade::Upgraded>>,
    mut worker: WorkerBody,
    mut closing: watch::Receiver<()>,
) {
    let mut ping = tokio::time::interval(PING_EVERY);
    let mut heard = Instant::now();
    let reason = loop {
        tokio::select! {
            message = socket.next() => {
                heard = Instant::now();
                match message {
                    Some(Ok(Message::Text(text))) => worker.push(ipc::TEXT, text.as_bytes()).await,
                    Some(Ok(Message::Binary(data))) => worker.push(ipc::TEXT + 1, &data).await,
                    // Pings are answered by the library.
                    Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_))) => {}
                    Some(Err(tungstenite::Error::Capacity(_))) => break CloseCode::Size,
                    // Left, broke the rules or sent too much. Dropping `worker` tells the app.
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return drop(socket.close(None).await),
                }
            }
            message = worker.next() => {
                let message = match message {
                    Some(Ok(message)) if !message.is_empty() => message,
                    Some(Ok(_)) => continue,
                    Some(Err(_)) => break CloseCode::Restart,
                    None => break CloseCode::Normal,
                };
                let data = message.slice(1..);
                let message = match (message[0], data) {
                    (ipc::TEXT, data) => Message::text(String::from_utf8_lossy(&data).into_owned()),
                    (_, data) => Message::Binary(data),
                };
                let sent = tokio::time::timeout(SEND_TIMEOUT, socket.send(message)).await;
                if !matches!(sent, Ok(Ok(()))) {
                    return;
                }
            }
            _ = ping.tick() => {
                if heard.elapsed() > PING_EVERY * 5 / 2 || socket.send(Message::Ping(Bytes::new())).await.is_err() {
                    return;
                }
            }
            _ = closing.changed() => break CloseCode::Away,
        }
    };
    let close = socket.close(Some(CloseFrame { code: reason, reason: "".into() }));
    let _ = tokio::time::timeout(Duration::from_secs(1), close).await;
    if reason == CloseCode::Size {
        // Ending while the rest of the message arrives would destroy the reason on its way.
        let mut nowhere = tokio::io::sink();
        let rest = tokio::io::copy(socket.get_mut(), &mut nowhere);
        let _ = tokio::time::timeout(Duration::from_secs(1), rest).await;
    }
}

fn text(status: u16, message: &str) -> Response {
    hyper::Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(full(message.to_owned()))
        .unwrap()
}

fn status_page(status: u16) -> Response {
    let title = StatusCode::from_u16(status).ok().and_then(|s| s.canonical_reason()).unwrap_or("Error");
    let html = format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\
         <title>{status} {title}</title><body style=\"font-family:system-ui;display:grid;place-items:center;min-height:90vh\">\
         <main><h1>{status}</h1><p>{title}</p></main></body></html>"
    );
    let mut response = text(status, &html);
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    if status == 503 {
        response.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
    }
    response
}

fn redirect(status: u16, location: &str) -> Response {
    match HeaderValue::from_str(location) {
        Ok(value) => hyper::Response::builder().status(status).header(header::LOCATION, value).body(empty()).unwrap(),
        Err(_) => status_page(400),
    }
}

/// Header values are bytes; JavaScript sees each byte as one character, as `fetch` does.
fn to_js(value: &HeaderValue) -> String {
    value.as_bytes().iter().map(|b| *b as char).collect()
}

fn from_js(name: &str, value: &str) -> Option<(HeaderName, HeaderValue)> {
    let bytes = value.chars().map(|c| u8::try_from(c).ok()).collect::<Option<Vec<u8>>>()?;
    Some((name.parse().ok()?, HeaderValue::from_bytes(&bytes).ok()?))
}

/// Headers about one connection, which must not be passed on.
fn is_hop_by_hop(name: &str) -> bool {
    matches!(
        name,
        "connection"
            | "keep-alive"
            | "proxy-connection"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "content-length"
    )
}

impl App {
    async fn respond(&self, request: Request<Upload>, peer: SocketAddr) -> Response {
        let started = Instant::now();
        let is_head = request.method() == Method::HEAD;
        let (method, path) = (request.method().clone(), request.uri().path().to_owned());
        // Unique per process and hard to confuse between restarts.
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
        let id = format!("{nanos:016x}{:04x}", self.request_ids.fetch_add(1, Relaxed) & 0xffff);

        let mut response = self.route(request, peer, &id).await;

        for (name, value) in &self.headers {
            if !response.headers().contains_key(name) {
                response.headers_mut().insert(name.clone(), value.clone());
            }
        }
        response.headers_mut().insert("x-request-id", id.parse().unwrap());
        if is_head {
            *response.body_mut() = empty();
        }
        let status = response.status().as_u16();
        self.metrics.requests.fetch_add(1, Relaxed);
        self.metrics.statuses[(status / 100).min(5) as usize].fetch_add(1, Relaxed);
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        tracing::debug!(%method, path, status, ms, id, "request");
        response
    }

    async fn route(&self, mut request: Request<Upload>, peer: SocketAddr, id: &str) -> Response {
        let config = &self.manifest.config;
        let raw_path = request.uri().path().to_owned();
        match raw_path.as_str() {
            "/_ferro/health" => return text(200, "ok"),
            "/_ferro/ready" => return self.readiness(),
            "/_ferro/metrics" if config.server.metrics => return text(200, &self.metrics_text()),
            _ => {}
        }

        // HTTP/2 has the host in the URI. The app finds it in the usual header.
        if let (hyper::Version::HTTP_2, Some(host)) = (request.version(), request.uri().authority()) {
            let host = HeaderValue::from_str(host.as_str()).unwrap_or(HeaderValue::from_static(""));
            request.headers_mut().insert(header::HOST, host);
        }
        let host = request.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("localhost").to_owned();
        if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]_".contains(&b)) {
            return text(400, "Bad Host header");
        }
        let hostname =
            host.rsplit_once(':').filter(|(_, p)| p.bytes().all(|b| b.is_ascii_digit())).map_or(&*host, |h| h.0);
        let allowed = &config.server.allowed_hosts;
        if !allowed.is_empty() && !allowed.iter().any(|a| a.eq_ignore_ascii_case(hostname)) {
            return text(421, "Unknown host");
        }
        if let Some(Door::ToHttps(port)) = request.extensions().get() {
            let port = if *port == 443 { String::new() } else { format!(":{port}") };
            let path = request.uri().path_and_query().map_or("/", |p| p.as_str());
            return redirect(308, &format!("https://{hostname}{port}{path}"));
        }

        // Invalid in a URL, and browsers treat it as "/", which could turn a redirect into another site.
        if raw_path.contains('\\') {
            return text(400, "Bad path");
        }
        let Some(path) = split_path(&raw_path) else {
            return self.not_found(request.headers()).await;
        };
        let is_read = matches!(*request.method(), Method::GET | Method::HEAD);
        let decoded = format!("/{}", path.join("/"));
        // A decoded "/" inside a segment must not look like a directory.
        let is_plain = !path.iter().any(|p| p.contains('/'));
        if let (true, true, Some(asset)) = (is_read, is_plain, self.manifest.assets.get(&decoded)) {
            return self.file(asset, 200, request.headers()).await;
        }
        if is_read && raw_path == "/_ferro/image" {
            return self.image(&request).await;
        }

        let ip = self.client_ip(request.headers(), peer);
        if let (Some(hits), Some(limit)) = (&self.hits, &config.security.rate_limit) {
            let count = hits.get_with(rate_limit_key(ip), Default::default).fetch_add(1, Relaxed);
            if count >= limit.max {
                let mut response = text(429, "Too many requests");
                let seconds = limit.window_ms.div_ceil(1000);
                response.headers_mut().insert(header::RETRY_AFTER, seconds.into());
                return response;
            }
        }
        if let Some((rule, params)) = self.redirects.find(&path) {
            return redirect(if rule.permanent { 308 } else { 307 }, &fill(&rule.destination, &params));
        }
        // "//host" is rejected by split_path, so this can only point to this site.
        if raw_path.len() > 1 && raw_path.ends_with('/') {
            let query = request.uri().query().map(|q| format!("?{q}")).unwrap_or_default();
            return redirect(308, &format!("{}{query}", raw_path.trim_end_matches('/')));
        }
        let is_safe = is_read || request.method() == Method::OPTIONS;
        let is_action = raw_path.starts_with("/_ferro/action/") && self.manifest.actions;
        if is_action && request.method() != Method::POST {
            return text(405, "Method not allowed");
        }
        let wants_socket =
            request.headers().get(header::UPGRADE).is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"));
        if let (true, Some((route, params))) = (wants_socket, self.sockets.find(&path)) {
            return self.socket(route, params, request, &host, ip, id).await;
        }
        // Actions change data, so they are always protected.
        if (config.security.csrf || is_action) && !is_safe && !self.same_origin(request.headers(), &host) {
            return text(403, "Cross-site request blocked. Add the site to security.allowedOrigins to allow it.");
        }

        if is_action {
            return self.dynamic(&self.actions, Params::default(), request, &host, ip, id).await;
        }
        let Some((route, params)) = self.routes.find(&path) else {
            return self.not_found(request.headers()).await;
        };
        match route.mode {
            Mode::Static if !route.middleware => match self.manifest.pages.get(&decoded) {
                Some(page) if is_read => self.file(page, 200, request.headers()).await,
                Some(_) => {
                    let mut response = text(405, "Method not allowed");
                    response.headers_mut().insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
                    response
                }
                None => self.not_found(request.headers()).await,
            },
            Mode::Incremental if !route.middleware && is_read => {
                self.incremental(route, params, &decoded, request, id).await
            }
            _ => self.dynamic(route, params, request, &host, ip, id).await,
        }
    }

    fn readiness(&self) -> Response {
        let working = self.pool.as_ref().is_none_or(|p| p.ready() > 0);
        if working && !self.shutting_down.load(SeqCst) { text(200, "ready") } else { text(503, "not ready") }
    }

    async fn file(&self, asset: &crate::manifest::Asset, status: u16, headers: &HeaderMap) -> Response {
        self.assets.serve(asset, status, headers).await.unwrap_or_else(|error| {
            tracing::error!(file = asset.file, %error, "could not read a built file");
            status_page(500)
        })
    }

    async fn image(&self, request: &Request<Upload>) -> Response {
        let Some((src, width)) = Images::parse(request.uri().query().unwrap_or("")) else {
            return text(404, "No such picture");
        };
        let headers = request.headers();
        if let Some(asset) = self.manifest.assets.get(&src) {
            let made = match self.images.local(asset) {
                Some(source) => self.images.serve(&source, width, headers).await,
                None => Ok(None),
            };
            if let Err(error) = &made {
                tracing::warn!(file = asset.file, %error, "could not convert a picture; sending the original");
            }
            if let Ok(Some(response)) = made {
                return response;
            }
            let mut original = self.file(asset, 200, headers).await;
            original.headers_mut().append(header::VARY, HeaderValue::from_static("accept"));
            return original;
        }
        if !self.images.remote.allows(&src) {
            if src.starts_with("http") {
                tracing::warn!(src, "a picture was refused because its host is not in images.remote");
            }
            return text(404, "No such picture");
        }
        let made = match self.images.web(&src).await {
            Ok(source) => self.images.serve(&source, width, headers).await,
            Err(error) => Err(error),
        };
        match made {
            Ok(Some(response)) => response,
            result => {
                if let Err(error) = result {
                    tracing::warn!(src, %error, "could not convert a picture; the browser gets the original");
                }
                redirect(302, &src)
            }
        }
    }

    async fn not_found(&self, headers: &HeaderMap) -> Response {
        self.file(&self.manifest.not_found, 404, headers).await
    }

    fn client_ip(&self, headers: &HeaderMap, peer: SocketAddr) -> IpAddr {
        // The nearest proxy appends the address it saw, so only the last entry is trustworthy.
        let forwarded = || {
            let last = headers.get_all("x-forwarded-for").iter().next_back()?.to_str().ok()?;
            last.rsplit(',').next()?.trim().parse().ok()
        };
        self.manifest.config.server.trust_proxy.then(forwarded).flatten().unwrap_or(peer.ip().to_canonical())
    }

    /// Blocks other websites from submitting forms with a visitor's cookies.
    fn same_origin(&self, headers: &HeaderMap, host: &str) -> bool {
        let get = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
        let origin = get("origin");
        if origin.is_some_and(|o| self.manifest.config.security.allowed_origins.iter().any(|a| a == o)) {
            return true;
        }
        match (get("sec-fetch-site"), origin) {
            (Some(site), _) => matches!(site, "same-origin" | "none"),
            (None, Some(origin)) => origin.split_once("://").is_some_and(|(_, h)| h.eq_ignore_ascii_case(host)),
            // Not a browser, so there are no ambient cookies to abuse.
            (None, None) => true,
        }
    }

    async fn incremental(
        &self,
        route: &Route,
        params: Params,
        path: &str,
        request: Request<Upload>,
        id: &str,
    ) -> Response {
        let Some(pool) = self.pool.clone() else { return status_page(500) };
        // Only declared query parameters reach the page, and only they are part of the key.
        let mut query: Vec<&str> = request
            .uri()
            .query()
            .unwrap_or("")
            .split('&')
            .filter(|pair| {
                let name = pair.split('=').next().unwrap_or("").replace('+', " ");
                let name = percent_encoding::percent_decode_str(&name).decode_utf8_lossy();
                route.cache.query.iter().any(|q| *q == name)
            })
            .collect();
        query.sort_unstable();
        let query = query.join("&");
        let raw_path = request.uri().path();
        let url = format!("http://localhost{raw_path}{}{query}", if query.is_empty() { "" } else { "?" });
        let mut tags: Vec<String> = route.cache.tags.iter().map(|t| fill_plain(t, &params)).collect();
        tags.push(format!("path:{path}"));
        let head = RequestHead {
            method: "GET".into(),
            url,
            headers: vec![],
            route_id: route.id.clone(),
            params,
            cached: true,
            has_body: false,
            socket: false,
            request_id: id.to_owned(),
        };
        let render = move || {
            async move {
                let (head, body) = pool.call(head, None, 0).await.map_err(WorkerError::status)?;
                let body = body.collect().await.map_err(|_| 502u16)?.to_bytes();
                Ok(Rendered { status: head.status, headers: head.headers, body })
            }
            .boxed()
        };
        // Segments are joined with a character that cannot appear decoded, so "a%2Fb" and "a/b" differ.
        let key = format!("{raw_path}?{query}");
        match self.cache.get_or_render(key, &route.cache, tags, render).await {
            Ok((entry, outcome)) => {
                self.metrics.cache[outcome as usize].fetch_add(1, Relaxed);
                self.cached_response(&entry, outcome, request.headers())
            }
            Err(status) => status_page(status),
        }
    }

    fn cached_response(&self, entry: &Entry, outcome: Outcome, request: &HeaderMap) -> Response {
        let status = StatusCode::from_u16(entry.rendered.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut response = hyper::Response::new(empty());
        let headers = response.headers_mut();
        for (name, value) in entry.rendered.headers.iter().filter_map(|(n, v)| from_js(n, v)) {
            if !is_hop_by_hop(name.as_str()) {
                headers.append(name, value);
            }
        }
        // Browsers must ask again each time, so revalidation is visible immediately.
        headers.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("public, max-age=0, must-revalidate"));
        let label = match outcome {
            Outcome::Hit => "HIT",
            Outcome::Stale => "STALE",
            Outcome::Miss => "MISS",
        };
        headers.insert("x-ferro-cache", HeaderValue::from_static(label));
        if status == StatusCode::OK {
            headers.insert(header::ETAG, entry.etag.parse().unwrap());
        }
        if entry.gzip.is_some() {
            headers.append(header::VARY, HeaderValue::from_static("accept-encoding"));
        }
        if status == StatusCode::OK && etag_matches(request, &entry.etag) {
            *response.status_mut() = StatusCode::NOT_MODIFIED;
            return response;
        }
        *response.status_mut() = status;
        let body = match &entry.gzip {
            Some(gzip) if self.manifest.config.compression && accepts(request, "gzip") => {
                response.headers_mut().insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
                gzip.clone()
            }
            _ => entry.rendered.body.clone(),
        };
        response.headers_mut().insert(header::CONTENT_LENGTH, body.len().into());
        *response.body_mut() = full(body);
        response
    }

    /// What a worker gets to know about a visitor's request.
    #[allow(clippy::too_many_arguments)]
    fn head(
        &self,
        parts: &hyper::http::request::Parts,
        route: &Route,
        params: Params,
        host: &str,
        ip: IpAddr,
        id: &str,
        has_body: bool,
    ) -> RequestHead {
        let trust_proxy = self.manifest.config.server.trust_proxy;
        let forwarded_proto = parts.headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok());
        let is_https = matches!(parts.extensions.get(), Some(Door::Https(_)));
        let scheme = if is_https || trust_proxy && forwarded_proto == Some("https") { "https" } else { "http" };
        let mut headers: Vec<(String, String)> = parts
            .headers
            .iter()
            .filter(|(name, _)| {
                let name = name.as_str();
                !is_hop_by_hop(name) && name != "x-real-ip" && (trust_proxy || !name.starts_with("x-forwarded-"))
            })
            .map(|(name, value)| (name.as_str().to_owned(), to_js(value)))
            .collect();
        headers.push(("x-real-ip".into(), ip.to_string()));
        RequestHead {
            method: parts.method.to_string(),
            url: format!("{scheme}://{host}{}", parts.uri.path_and_query().map_or("/", |p| p.as_str())),
            headers,
            route_id: route.id.clone(),
            params,
            cached: false,
            has_body,
            socket: false,
            request_id: id.to_owned(),
        }
    }

    async fn socket(
        &self,
        route: &Route,
        params: Params,
        mut request: Request<Upload>,
        host: &str,
        ip: IpAddr,
        id: &str,
    ) -> Response {
        let Some(pool) = &self.pool else { return status_page(500) };
        let get = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
        // Browsers let any website open a WebSocket with the visitor's cookies, and say which one it is.
        let trusted = get("origin").is_none_or(|origin| {
            self.manifest.config.security.allowed_origins.iter().any(|a| a == origin)
                || origin.split_once("://").is_some_and(|(_, h)| h.eq_ignore_ascii_case(host))
        });
        if !trusted {
            return text(403, "Cross-site request blocked. Add the site to security.allowedOrigins to allow it.");
        }
        let (Some(key), Some("13")) = (get("sec-websocket-key"), get("sec-websocket-version")) else {
            return text(400, "Not a valid WebSocket request");
        };
        let accept = derive_accept_key(key.as_bytes());
        let upgrade = hyper::upgrade::on(&mut request);
        let (parts, _) = request.into_parts();
        let head = RequestHead { socket: true, ..self.head(&parts, route, params, host, ip, id, false) };
        let (head, worker) = match pool.call(head, None, 0).await {
            Ok(result) => result,
            Err(error) => {
                tracing::warn!(?error, route = route.id, id, "WebSocket failed");
                return status_page(error.status());
            }
        };
        if head.status != 101 {
            let mut response = text(head.status, "");
            *response.body_mut() = worker.boxed_unsync();
            return response;
        }
        let closing = self.closing.subscribe();
        tokio::spawn(async move {
            let Ok(Ok(stream)) = tokio::time::timeout(Duration::from_secs(10), upgrade).await else { return };
            let config =
                WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
            let socket = WebSocketStream::from_raw_socket(TokioIo::new(stream), Role::Server, Some(config)).await;
            run_socket(socket, worker, closing).await;
        });
        hyper::Response::builder()
            .status(101)
            .header(header::CONNECTION, "Upgrade")
            .header(header::UPGRADE, "websocket")
            .header(header::SEC_WEBSOCKET_ACCEPT, accept)
            .body(empty())
            .unwrap()
    }

    async fn dynamic(
        &self,
        route: &Route,
        params: Params,
        request: Request<Upload>,
        host: &str,
        ip: IpAddr,
        id: &str,
    ) -> Response {
        let Some(pool) = &self.pool else { return status_page(500) };
        let config = &self.manifest.config.server;
        let (parts, body) = request.into_parts();
        if body.size_hint().lower() > config.body_limit as u64 {
            return text(413, "Request body too large");
        }
        let has_body = !body.is_end_stream();
        let head = self.head(&parts, route, params, host, ip, id, has_body);
        let (head, body) = match pool.call(head, has_body.then_some(body), config.body_limit).await {
            Ok(result) => result,
            Err(error) => {
                tracing::warn!(?error, route = route.id, id, "request failed");
                return status_page(error.status());
            }
        };
        let Ok(status) = StatusCode::from_u16(head.status) else { return status_page(500) };
        let mut response = hyper::Response::new(empty());
        *response.status_mut() = status;
        for (name, value) in &head.headers {
            match from_js(name, value) {
                Some((name, _)) if is_hop_by_hop(name.as_str()) => {}
                Some((name, value)) => drop(response.headers_mut().append(name, value)),
                None => tracing::warn!(name, "dropped a response header with invalid characters"),
            }
        }
        if matches!(head.status, 204 | 304) {
            return response;
        }
        let headers = response.headers_mut();
        let compressible =
            headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(compressible_type);
        let gzip = self.manifest.config.compression
            && compressible
            && !headers.contains_key(header::CONTENT_ENCODING)
            && accepts(&parts.headers, "gzip");
        if compressible {
            headers.append(header::VARY, HeaderValue::from_static("accept-encoding"));
        }
        *response.body_mut() = if gzip {
            // The bytes differ from the uncompressed ones, so a strong validator would be wrong.
            headers.remove(header::ETAG);
            headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            GzipBody::new(body.boxed_unsync()).boxed_unsync()
        } else {
            body.boxed_unsync()
        };
        response
    }

    fn metrics_text(&self) -> String {
        let mut out = String::new();
        let m = &self.metrics;
        let _ = writeln!(out, "ferro_requests_total {}", m.requests.load(Relaxed));
        for (class, count) in m.statuses.iter().enumerate().skip(1) {
            let _ = writeln!(out, "ferro_responses_total{{class=\"{class}xx\"}} {}", count.load(Relaxed));
        }
        for (outcome, count) in ["hit", "stale", "miss"].iter().zip(&m.cache) {
            let _ = writeln!(out, "ferro_cache_total{{result=\"{outcome}\"}} {}", count.load(Relaxed));
        }
        if let Some(pool) = &self.pool {
            let _ = writeln!(out, "ferro_workers_ready {}", pool.ready());
            let _ = writeln!(out, "ferro_worker_restarts_total {}", pool.restarts.load(Relaxed));
            let _ = writeln!(out, "ferro_requests_in_flight {}", pool.in_flight());
        }
        out
    }
}

/// One household usually owns a whole IPv6 /64.
fn rate_limit_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => Ipv6Addr::from_bits(v6.to_bits() & !(u64::MAX as u128)).into(),
        v4 => v4,
    }
}

/// Everything except the characters RFC 3986 calls "unreserved".
const UNSAFE: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'&')
    .add(b'+')
    .add(b'/')
    .add(b':')
    .add(b';')
    .add(b'<')
    .add(b'=')
    .add(b'>')
    .add(b'?')
    .add(b'@')
    .add(b'[')
    .add(b'\\')
    .add(b']')
    .add(b'^')
    .add(b'`')
    .add(b'{')
    .add(b'|')
    .add(b'}');

fn fill_with(template: &str, params: &Params, encode: fn(&str) -> String) -> String {
    let mut out = template.to_owned();
    for (name, value) in params {
        let value = match value {
            serde_json::Value::Array(parts) => {
                parts.iter().filter_map(|p| p.as_str()).map(encode).collect::<Vec<_>>().join("/")
            }
            other => encode(other.as_str().unwrap_or("")),
        };
        for pattern in [format!("[[...{name}]]"), format!("[...{name}]"), format!("[{name}]")] {
            out = out.replace(&pattern, &value);
        }
    }
    out
}

/// "/new/[slug]" with a slug becomes a URL.
fn fill(template: &str, params: &Params) -> String {
    fill_with(template, params, |v| utf8_percent_encode(v, UNSAFE).to_string())
}

/// "post:[slug]" with a slug becomes a cache tag.
fn fill_plain(template: &str, params: &Params) -> String {
    fill_with(template, params, str::to_owned)
}

/// Compresses a stream chunk by chunk, flushing each one so streamed HTML is not held back.
struct GzipBody {
    inner: Body,
    encoder: Option<flate2::write::GzEncoder<Vec<u8>>>,
}

impl GzipBody {
    fn new(inner: Body) -> Self {
        Self { inner, encoder: Some(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(3))) }
    }
}

impl hyper::body::Body for GzipBody {
    type Data = Bytes;
    type Error = BoxError;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
        let this = &mut *self;
        let Some(encoder) = &mut this.encoder else { return Poll::Ready(None) };
        let data = match std::task::ready!(Pin::new(&mut this.inner).poll_frame(cx)) {
            Some(Ok(frame)) => frame.into_data().unwrap_or_default(),
            Some(Err(e)) => return Poll::Ready(Some(Err(e))),
            None => {
                let rest = this.encoder.take().unwrap().finish()?;
                return Poll::Ready(Some(Ok(Frame::data(rest.into()))));
            }
        };
        encoder.write_all(&data)?;
        encoder.flush()?;
        Poll::Ready(Some(Ok(Frame::data(std::mem::take(encoder.get_mut()).into()))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_are_encoded_for_urls_only() {
        let params: Params = serde_json::from_str(r#"{"slug":"a/b?c","rest":["x","y z"]}"#).unwrap();
        assert_eq!(fill("/new/[slug]/[...rest]", &params), "/new/a%2Fb%3Fc/x/y%20z");
        assert_eq!(fill_plain("post:[slug]", &params), "post:a/b?c");
    }

    #[test]
    fn ipv6_neighbours_share_a_limit() {
        let key = |s: &str| rate_limit_key(s.parse().unwrap());
        assert_eq!(key("2001:db8:1:2::1"), key("2001:db8:1:2:ffff::9"));
        assert_ne!(key("2001:db8:1:2::1"), key("2001:db8:1:3::1"));
        assert_ne!(key("10.0.0.1"), key("10.0.0.2"));
    }

    #[tokio::test]
    async fn gzip_flushes_every_chunk() {
        use std::io::Read;
        let chunks = futures_util::stream::iter(["hello ", "world"].map(|s| Ok(Bytes::from(s))));
        let mut body = GzipBody::new(crate::worker::StreamBody(chunks).boxed_unsync());
        let mut wire = body.frame().await.unwrap().unwrap().into_data().unwrap().to_vec();
        let mut first = [0; 6];
        flate2::read::GzDecoder::new(&wire[..]).read_exact(&mut first).unwrap();
        assert_eq!(&first, b"hello ", "the first chunk must be readable before the second is sent");
        wire.extend(body.collect().await.unwrap().to_bytes());
        let mut all = String::new();
        flate2::read::GzDecoder::new(&wire[..]).read_to_string(&mut all).unwrap();
        assert_eq!(all, "hello world");
    }
}
