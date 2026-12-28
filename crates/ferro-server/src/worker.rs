//! Supervises Node.js worker processes and runs requests on them.
//!
//! A crash, hang or memory leak in application code costs the requests on that one
//! worker. The HTTP server keeps running and a replacement is started.
use crate::{
    BoxError,
    ipc::{self, Listener, WINDOW, frame},
    manifest::RuntimeConfig,
};
use bytes::Bytes;
use futures_util::Stream;
use http_body_util::BodyExt;
use hyper::body::{Body, Frame};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    pin::Pin,
    process::Stdio,
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering::*},
    },
    task::{Context, Poll},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot},
    time::{sleep, timeout},
};

const HEARTBEAT: Duration = Duration::from_secs(1);
const START_TIMEOUT: Duration = Duration::from_secs(30);
const RETIRE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestHead {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub route_id: String,
    pub params: crate::router::Params,
    /// True when the response will be shared: the request then carries no visitor data.
    pub cached: bool,
    pub has_body: bool,
    pub request_id: String,
}

#[derive(Debug, Deserialize)]
pub struct ResponseHead {
    pub status: u16,
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerError {
    Overloaded,
    Timeout,
    Crashed,
    BodyTooLarge,
    Failed,
}

impl WorkerError {
    pub fn status(self) -> u16 {
        match self {
            Self::Overloaded => 503,
            Self::Timeout => 504,
            Self::Crashed => 502,
            Self::BodyTooLarge => 413,
            Self::Failed => 500,
        }
    }
}

struct Exchange {
    head: Option<oneshot::Sender<Result<ResponseHead, WorkerError>>>,
    body: mpsc::UnboundedSender<Result<Bytes, BoxError>>,
    upload_credit: Arc<Semaphore>,
}

struct Connection {
    /// Unbounded, but never large: requests are capped by the pool and bodies by `WINDOW`.
    tx: mpsc::UnboundedSender<Bytes>,
    exchanges: Mutex<HashMap<u32, Exchange>>,
    next_id: AtomicU32,
    in_flight: AtomicUsize,
    last_pong: Mutex<Instant>,
    rss: AtomicU64,
    closed: AtomicBool,
}

impl Connection {
    fn send(&self, kind: u8, stream: u32, payload: &[u8]) {
        // Fails only when the worker is gone, which the reader task reports.
        let _ = self.tx.send(frame(kind, stream, payload));
    }

    fn fail(&self, id: u32, error: WorkerError) {
        if let Some(mut x) = self.exchanges.lock().unwrap().remove(&id) {
            x.upload_credit.close();
            match x.head.take() {
                Some(head) => drop(head.send(Err(error))),
                None => drop(x.body.send(Err("the worker stopped before finishing the response".into()))),
            }
        }
    }

    fn close(&self) {
        self.closed.store(true, SeqCst);
        let ids: Vec<u32> = self.exchanges.lock().unwrap().keys().copied().collect();
        for id in ids {
            self.fail(id, WorkerError::Crashed);
        }
    }
}

type OnInvalidate = Arc<dyn Fn(Vec<String>) + Send + Sync>;

pub struct Pool {
    config: RuntimeConfig,
    size: usize,
    node: PathBuf,
    entry: PathBuf,
    dist: PathBuf,
    connections: RwLock<Vec<Arc<Connection>>>,
    slots: Arc<Semaphore>,
    waiting: AtomicUsize,
    stopping: AtomicBool,
    pub restarts: AtomicU64,
    on_invalidate: OnInvalidate,
}

impl Pool {
    pub fn start(
        config: RuntimeConfig,
        node: PathBuf,
        entry: PathBuf,
        dist: PathBuf,
        on_invalidate: OnInvalidate,
    ) -> Arc<Self> {
        let size = match config.workers {
            0 => std::thread::available_parallelism().map_or(1, |n| n.get()),
            n => n,
        };
        let pool = Arc::new(Self {
            slots: Arc::new(Semaphore::new(size * config.concurrency.max(1))),
            config,
            size,
            node,
            entry,
            dist,
            connections: Default::default(),
            waiting: Default::default(),
            stopping: Default::default(),
            restarts: Default::default(),
            on_invalidate,
        });
        for slot in 0..size {
            tokio::spawn(pool.clone().run_slot(slot));
        }
        pool
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub fn ready(&self) -> usize {
        self.connections.read().unwrap().len()
    }

    pub fn in_flight(&self) -> usize {
        self.connections.read().unwrap().iter().map(|c| c.in_flight.load(Relaxed)).sum()
    }

    /// Stops replacing workers. The processes themselves end when the server exits.
    pub fn stop(&self) {
        self.stopping.store(true, SeqCst);
    }

    /// Keeps one worker alive in this slot, waiting longer after each quick failure.
    async fn run_slot(self: Arc<Self>, slot: usize) {
        let mut backoff = Duration::from_millis(100);
        loop {
            let started = Instant::now();
            match self.spawn_worker(slot).await {
                Ok((child, connection)) => {
                    self.connections.write().unwrap().push(connection.clone());
                    let reason = self.supervise(child, &connection).await;
                    if self.stopping.load(SeqCst) {
                        return;
                    }
                    tracing::warn!(slot, reason, "worker stopped; starting a new one");
                }
                Err(e) => tracing::error!(slot, error = %e, "worker failed to start"),
            }
            if self.stopping.load(SeqCst) {
                return;
            }
            self.restarts.fetch_add(1, Relaxed);
            if started.elapsed() > Duration::from_secs(10) {
                backoff = Duration::from_millis(100);
            }
            sleep(backoff).await;
            backoff = (backoff * 2).min(Duration::from_secs(5));
        }
    }

    async fn spawn_worker(&self, slot: usize) -> Result<(Child, Arc<Connection>), BoxError> {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos() as u64;
        let name = format!("ferro-{}-{}-{nanos:x}", std::process::id(), COUNTER.fetch_add(1, Relaxed));
        let listener = Listener::new(&name)?;
        let heap_mb = (self.config.max_memory_per_worker / (1024 * 1024)).max(64);
        let mut child = Command::new(&self.node)
            .arg(format!("--max-old-space-size={heap_mb}"))
            .arg("--enable-source-maps")
            .arg(&self.entry)
            .arg(listener.address())
            .arg(&self.dist)
            .env("NODE_ENV", "production")
            .env("FERRO_WORKER", slot.to_string())
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("could not run Node.js at {}: {e}", self.node.display()))?;

        let mut stream = tokio::select! {
            s = listener.accept() => s?,
            status = child.wait() => return Err(format!("the worker exited while starting ({})", status?).into()),
            _ = sleep(START_TIMEOUT) => return Err("the worker did not connect in time".into()),
        };
        let (kind, _, payload) = tokio::select! {
            f = timeout(START_TIMEOUT, ipc::read_frame(&mut stream)) => f??,
            status = child.wait() => return Err(format!("the worker exited while loading the app ({})", status?).into()),
        };
        let hello: serde_json::Value = serde_json::from_slice(&payload)?;
        if kind != ipc::READY || hello["protocol"] != ipc::PROTOCOL {
            return Err("the ferrojs package and the ferro-server binary have different versions".into());
        }

        let (tx, mut rx) = mpsc::unbounded_channel::<Bytes>();
        let connection = Arc::new(Connection {
            tx,
            exchanges: Default::default(),
            next_id: Default::default(),
            in_flight: Default::default(),
            last_pong: Mutex::new(Instant::now()),
            rss: Default::default(),
            closed: Default::default(),
        });
        let (reader, mut writer) = tokio::io::split(stream);
        tokio::spawn(async move {
            while let Some(first) = rx.recv().await {
                // Join frames that are already waiting into one write.
                let mut batch = Vec::from(first);
                while batch.len() < 64 * 1024 {
                    let Ok(next) = rx.try_recv() else { break };
                    batch.extend_from_slice(&next);
                }
                if writer.write_all(&batch).await.is_err() {
                    break;
                }
            }
        });
        let (conn, on_invalidate) = (connection.clone(), self.on_invalidate.clone());
        tokio::spawn(async move {
            let mut reader = BufReader::with_capacity(64 * 1024, reader);
            while let Ok((kind, id, payload)) = ipc::read_frame(&mut reader).await {
                receive(&conn, &on_invalidate, kind, id, payload);
            }
            conn.close();
        });
        Ok((child, connection))
    }

    /// Returns when the slot needs a new worker.
    async fn supervise(self: &Arc<Self>, mut child: Child, connection: &Arc<Connection>) -> &'static str {
        let hang = Duration::from_millis(self.config.hang_timeout);
        let mut last_check = Instant::now();
        let reason = loop {
            tokio::select! {
                _ = child.wait() => break "it crashed or exited",
                _ = sleep(HEARTBEAT) => {
                    // After the whole machine slept or stalled, an old pong proves nothing.
                    let stalled = last_check.elapsed() > HEARTBEAT * 3;
                    last_check = Instant::now();
                    if stalled {
                        *connection.last_pong.lock().unwrap() = last_check;
                    }
                    if connection.closed.load(SeqCst) {
                        break "its connection closed";
                    }
                    if connection.last_pong.lock().unwrap().elapsed() > hang {
                        break "it stopped responding";
                    }
                    if connection.rss.load(Relaxed) > self.config.max_memory_per_worker {
                        self.forget(connection);
                        // Let running requests finish while the replacement starts.
                        let connection = connection.clone();
                        tokio::spawn(async move {
                            let deadline = Instant::now() + RETIRE_TIMEOUT;
                            while connection.in_flight.load(SeqCst) > 0 && Instant::now() < deadline {
                                sleep(Duration::from_millis(50)).await;
                            }
                            let _ = child.kill().await;
                        });
                        return "it used too much memory";
                    }
                    connection.send(ipc::PING, 0, &[]);
                }
            }
        };
        self.forget(connection);
        let _ = child.kill().await;
        connection.close();
        reason
    }

    fn forget(&self, connection: &Arc<Connection>) {
        self.connections.write().unwrap().retain(|c| !Arc::ptr_eq(c, connection));
    }

    async fn pick(&self) -> Arc<Connection> {
        loop {
            let best = {
                let all = self.connections.read().unwrap();
                all.iter().filter(|c| !c.closed.load(SeqCst)).min_by_key(|c| c.in_flight.load(Relaxed)).cloned()
            };
            match best {
                Some(connection) => return connection,
                None => sleep(Duration::from_millis(10)).await,
            }
        }
    }

    /// Sends one request to the least busy worker. Never retries: the handler may have had effects.
    pub async fn call(
        &self,
        head: RequestHead,
        body: Option<hyper::body::Incoming>,
        body_limit: usize,
    ) -> Result<(ResponseHead, WorkerBody), WorkerError> {
        let limit = Duration::from_millis(self.config.request_timeout);
        timeout(limit, self.call_inner(head, body, body_limit)).await.unwrap_or(Err(WorkerError::Timeout))
    }

    async fn call_inner(
        &self,
        head: RequestHead,
        body: Option<hyper::body::Incoming>,
        body_limit: usize,
    ) -> Result<(ResponseHead, WorkerBody), WorkerError> {
        let permit = match self.slots.clone().try_acquire_owned() {
            Ok(permit) => permit,
            Err(_) => {
                let _waiting = Waiting::enter(&self.waiting, self.config.max_pending_requests)?;
                self.slots.clone().acquire_owned().await.map_err(|_| WorkerError::Crashed)?
            }
        };
        let connection = self.pick().await;
        let payload = serde_json::to_vec(&head).map_err(|_| WorkerError::Failed)?;
        let (head_tx, head_rx) = oneshot::channel();
        let (body_tx, body_rx) = mpsc::unbounded_channel();
        let upload_credit = Arc::new(Semaphore::new(WINDOW));
        let id = connection.next_id.fetch_add(1, Relaxed);
        connection
            .exchanges
            .lock()
            .unwrap()
            .insert(id, Exchange { head: Some(head_tx), body: body_tx, upload_credit: upload_credit.clone() });
        connection.in_flight.fetch_add(1, SeqCst);
        // From here on, dropping `response` tells the worker to stop.
        let mut response =
            WorkerBody { connection: connection.clone(), id, rx: body_rx, finished: false, _permit: permit };
        if connection.closed.load(SeqCst) {
            return Err(WorkerError::Crashed);
        }
        connection.send(ipc::REQUEST, id, &payload);
        if let Some(body) = body {
            tokio::spawn(upload(connection.clone(), id, body, body_limit, upload_credit));
        }
        match head_rx.await.unwrap_or(Err(WorkerError::Crashed)) {
            Ok(head) => Ok((head, response)),
            Err(error) => {
                response.finished = error != WorkerError::BodyTooLarge;
                Err(error)
            }
        }
    }
}

struct Waiting<'a>(&'a AtomicUsize);

impl<'a> Waiting<'a> {
    fn enter(count: &'a AtomicUsize, max: usize) -> Result<Self, WorkerError> {
        let guard = Self(count);
        if count.fetch_add(1, SeqCst) >= max { Err(WorkerError::Overloaded) } else { Ok(guard) }
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, SeqCst);
    }
}

async fn upload(
    connection: Arc<Connection>,
    id: u32,
    mut body: hyper::body::Incoming,
    limit: usize,
    credit: Arc<Semaphore>,
) {
    let mut total = 0;
    while let Some(next) = body.frame().await {
        let Ok(next) = next else {
            // The visitor disconnected mid-upload.
            connection.send(ipc::CANCEL, id, &[]);
            return connection.fail(id, WorkerError::Failed);
        };
        let Ok(mut data) = next.into_data() else { continue };
        total += data.len();
        if total > limit {
            connection.send(ipc::CANCEL, id, &[]);
            return connection.fail(id, WorkerError::BodyTooLarge);
        }
        while !data.is_empty() {
            let part = data.split_to(data.len().min(64 * 1024));
            // Closed once the response is finished or cancelled.
            let Ok(permit) = credit.acquire_many(part.len() as u32).await else { return };
            permit.forget();
            connection.send(ipc::BODY, id, &part);
        }
    }
    connection.send(ipc::END, id, &[]);
}

fn receive(connection: &Connection, on_invalidate: &OnInvalidate, kind: u8, id: u32, payload: Bytes) {
    match kind {
        ipc::RESPONSE => {
            let head = serde_json::from_slice::<ResponseHead>(&payload).map_err(|_| WorkerError::Failed);
            if let Some(x) = connection.exchanges.lock().unwrap().get_mut(&id) {
                if let Some(tx) = x.head.take() {
                    let _ = tx.send(head);
                }
            }
        }
        ipc::BODY => {
            if let Some(x) = connection.exchanges.lock().unwrap().get(&id) {
                let _ = x.body.send(Ok(payload));
            }
        }
        // Dropping the sender ends the response body.
        ipc::END => {
            if let Some(x) = connection.exchanges.lock().unwrap().remove(&id) {
                x.upload_credit.close();
            }
        }
        ipc::ERROR => connection.fail(id, WorkerError::Failed),
        ipc::CREDIT => {
            if let (Some(x), Ok(n)) = (connection.exchanges.lock().unwrap().get(&id), <[u8; 4]>::try_from(&payload[..]))
            {
                x.upload_credit.add_permits(u32::from_le_bytes(n) as usize);
            }
        }
        ipc::PONG => {
            *connection.last_pong.lock().unwrap() = Instant::now();
            if let Ok(n) = <[u8; 8]>::try_from(&payload[..]) {
                connection.rss.store(u64::from_le_bytes(n), Relaxed);
            }
        }
        ipc::INVALIDATE => {
            on_invalidate(serde_json::from_slice(&payload).unwrap_or_default());
            connection.send(ipc::INVALIDATED, id, &[]);
        }
        other => tracing::warn!(kind = other, "unknown frame from a worker"),
    }
}

/// A response body streamed from a worker. Dropping it early cancels the request.
pub struct WorkerBody {
    connection: Arc<Connection>,
    id: u32,
    rx: mpsc::UnboundedReceiver<Result<Bytes, BoxError>>,
    finished: bool,
    _permit: OwnedSemaphorePermit,
}

impl Body for WorkerBody {
    type Data = Bytes;
    type Error = BoxError;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
        match std::task::ready!(self.rx.poll_recv(cx)) {
            Some(Ok(data)) => {
                self.connection.send(ipc::CREDIT, self.id, &(data.len() as u32).to_le_bytes());
                Poll::Ready(Some(Ok(Frame::data(data))))
            }
            Some(Err(e)) => {
                self.finished = true;
                Poll::Ready(Some(Err(e)))
            }
            None => {
                self.finished = true;
                Poll::Ready(None)
            }
        }
    }
}

impl Drop for WorkerBody {
    fn drop(&mut self) {
        if let Some(x) = self.connection.exchanges.lock().unwrap().remove(&self.id) {
            x.upload_credit.close();
            if !self.finished {
                self.connection.send(ipc::CANCEL, self.id, &[]);
            }
        }
        self.connection.in_flight.fetch_sub(1, SeqCst);
    }
}

/// Adapts any stream of chunks to an HTTP body.
pub struct StreamBody<S>(pub S);

impl<S: Stream<Item = std::io::Result<Bytes>> + Unpin> Body for StreamBody<S> {
    type Data = Bytes;
    type Error = BoxError;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
        Pin::new(&mut self.0).poll_next(cx).map(|o| o.map(|r| r.map(Frame::data).map_err(Into::into)))
    }
}
