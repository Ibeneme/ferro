//! Frames exchanged with a JavaScript worker over a Unix socket or Windows named pipe.
//!
//! `u32le payload length | u8 type | u32le stream id | payload`
//! The JavaScript side is `packages/ferrojs/src/worker.js`; change both together.
use bytes::{BufMut, Bytes, BytesMut};
use std::io;
use tokio::io::{AsyncRead, AsyncReadExt};

pub const PROTOCOL: u64 = 2;
/// Bytes either side may send before the receiver grants more.
pub const WINDOW: usize = 256 * 1024;
const MAX_FRAME: usize = 16 * 1024 * 1024;

pub const REQUEST: u8 = 1;
pub const RESPONSE: u8 = 2;
pub const BODY: u8 = 3;
pub const END: u8 = 4;
pub const CREDIT: u8 = 5;
pub const CANCEL: u8 = 6;
pub const ERROR: u8 = 7;
pub const PING: u8 = 8;
pub const PONG: u8 = 9;
pub const INVALIDATE: u8 = 10;
pub const INVALIDATED: u8 = 11;
pub const READY: u8 = 12;
/// Looks up saved data. The answer has the same type and id.
pub const CACHE_GET: u8 = 13;
pub const CACHE_SET: u8 = 14;
/// The payload is a topic.
pub const SUBSCRIBE: u8 = 15;
pub const UNSUBSCRIBE: u8 = 16;
/// A topic, a zero byte, then a message as in a WebSocket's BODY frame.
pub const PUBLISH: u8 = 17;

// On a WebSocket, every BODY frame is one message: this byte, then the data.
pub const TEXT: u8 = 0;

pub fn frame(kind: u8, stream: u32, payload: &[u8]) -> Bytes {
    let mut b = BytesMut::with_capacity(9 + payload.len());
    b.put_u32_le(payload.len() as u32);
    b.put_u8(kind);
    b.put_u32_le(stream);
    b.put_slice(payload);
    b.freeze()
}

pub async fn read_frame(r: &mut (impl AsyncRead + Unpin)) -> io::Result<(u8, u32, Bytes)> {
    let len = r.read_u32_le().await? as usize;
    let kind = r.read_u8().await?;
    let stream = r.read_u32_le().await?;
    if len > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut payload = vec![0; len];
    r.read_exact(&mut payload).await?;
    Ok((kind, stream, payload.into()))
}

pub use platform::Listener;

#[cfg(unix)]
mod platform {
    use std::{io, os::unix::fs::DirBuilderExt, path::PathBuf};
    pub type Stream = tokio::net::UnixStream;

    /// A socket in a directory only this user can enter, removed on drop.
    pub struct Listener {
        inner: tokio::net::UnixListener,
        dir: PathBuf,
    }

    impl Listener {
        pub fn new(name: &str) -> io::Result<Self> {
            let dir = std::env::temp_dir().join(name);
            std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
            let inner = tokio::net::UnixListener::bind(dir.join("s"))?;
            Ok(Self { inner, dir })
        }
        pub fn address(&self) -> String {
            self.dir.join("s").to_string_lossy().into_owned()
        }
        pub async fn accept(self) -> io::Result<Stream> {
            Ok(self.inner.accept().await?.0)
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(self.dir.join("s"));
            let _ = std::fs::remove_dir(&self.dir);
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::io;
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    pub type Stream = NamedPipeServer;

    pub struct Listener {
        inner: NamedPipeServer,
        address: String,
    }

    impl Listener {
        pub fn new(name: &str) -> io::Result<Self> {
            let address = format!(r"\\.\pipe\{name}");
            // Fails if another process already owns this name; remote clients are refused by default.
            let inner = ServerOptions::new().first_pipe_instance(true).max_instances(1).create(&address)?;
            Ok(Self { inner, address })
        }
        pub fn address(&self) -> String {
            self.address.clone()
        }
        pub async fn accept(self) -> io::Result<Stream> {
            self.inner.connect().await?;
            Ok(self.inner)
        }
    }
}
