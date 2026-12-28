//! ferro-server: runs a built FerroJS app. See docs/how-it-works.md.
mod assets;
mod cache;
mod images;
mod ipc;
mod live;
mod manifest;
mod remote;
mod router;
mod server;
mod shared;
mod tls;
mod worker;

use bytes::Bytes;
use http_body_util::{BodyExt, combinators::UnsyncBoxBody};
use std::path::PathBuf;

pub type BoxError = Box<dyn std::error::Error + Send + Sync>;
pub type Body = UnsyncBoxBody<Bytes, BoxError>;
pub type Response = hyper::Response<Body>;

pub fn full(bytes: impl Into<Bytes>) -> Body {
    http_body_util::Full::new(bytes.into()).map_err(|e| match e {}).boxed_unsync()
}

pub fn empty() -> Body {
    full(Bytes::new())
}

fn main() {
    let filter = tracing_subscriber::EnvFilter::try_from_env("FERRO_LOG").unwrap_or_else(|_| "info".into());
    let log = tracing_subscriber::fmt().with_env_filter(filter).with_target(false).with_writer(std::io::stderr);
    if std::env::var("FERRO_LOG_FORMAT").is_ok_and(|v| v == "json") {
        log.json().init()
    } else {
        log.init()
    }

    if let Err(error) = run() {
        eprintln!("\n  FerroJS could not start: {error}\n");
        std::process::exit(1);
    }
}

fn run() -> Result<(), BoxError> {
    let mut args = std::env::args().skip(1);
    let (mut dist, mut node, mut worker) = (None, None, None);
    let mut prepare = None;
    let (mut host, mut port) = (std::env::var("HOST").ok(), std::env::var("PORT").ok());
    while let Some(flag) = args.next() {
        if flag == "--version" {
            println!("{}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        let value = args.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--dist" => dist = Some(PathBuf::from(value)),
            "--node" => node = Some(PathBuf::from(value)),
            "--worker" => worker = Some(PathBuf::from(value)),
            "--prepare-images" => prepare = Some(PathBuf::from(value)),
            "--host" => host = Some(value),
            "--port" => port = Some(value),
            _ => return Err(format!("unknown option {flag}").into()),
        }
    }
    let port = port.map(|p| p.parse::<u16>().map_err(|_| format!("\"{p}\" is not a valid port"))).transpose()?;
    let dist = dist.ok_or("--dist is required")?;
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    if let Some(list) = prepare {
        return runtime.block_on(server::prepare_images(&dist, &list));
    }
    let options = server::Options {
        dist,
        node: node.unwrap_or_else(|| "node".into()),
        worker: worker.ok_or("--worker is required")?,
        host,
        port,
    };
    runtime.block_on(server::run(options))
}
