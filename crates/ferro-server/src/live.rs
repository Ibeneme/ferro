//! Passes published WebSocket messages between machines, through a Redis channel.
//! Messages are not kept: a machine that cannot reach Redis at that moment misses them.
use bytes::Bytes;
use futures_util::StreamExt;
use std::{
    hash::{BuildHasher, Hasher, RandomState},
    time::Duration,
};
use tokio::{
    sync::mpsc,
    time::{sleep, timeout},
};

const CHANNEL: &str = "ferro:live";
/// Messages that may wait for a slow Redis. More are dropped instead of filling the memory.
const MAX_WAITING: usize = 1000;
const RETRY: Duration = Duration::from_secs(1);
/// Each machine sends an empty message this often. Hearing nothing for longer means a dead connection.
const HEARTBEAT: Duration = Duration::from_secs(20);

pub struct Live(mpsc::Sender<Bytes>);

impl Live {
    /// Calls `deliver` for each message that another machine published.
    pub fn new(url: &str, deliver: impl Fn(Bytes) + Send + Sync + 'static) -> redis::RedisResult<Self> {
        let client = redis::Client::open(url)?;
        // Recognizes our own messages, which were already delivered.
        let own = RandomState::new().build_hasher().finish().to_be_bytes();
        let (tx, rx) = mpsc::channel(MAX_WAITING);
        tokio::spawn(send(client.clone(), own, rx));
        tokio::spawn(async move {
            loop {
                // shared.rs reports a lost connection.
                let _ = receive(&client, &own, &deliver).await;
                sleep(RETRY).await;
            }
        });
        Ok(Self(tx))
    }

    pub fn publish(&self, message: Bytes) {
        if self.0.try_send(message).is_err() {
            tracing::warn!("Redis is too slow; other machines miss a WebSocket message");
        }
    }
}

async fn receive(client: &redis::Client, own: &[u8], deliver: &impl Fn(Bytes)) -> redis::RedisResult<()> {
    let mut channel = client.get_async_pubsub().await?;
    channel.subscribe(CHANNEL).await?;
    let mut messages = channel.on_message();
    while let Ok(Some(message)) = timeout(HEARTBEAT * 3, messages.next()).await {
        let bytes = Bytes::from(message.get_payload::<Vec<u8>>()?);
        if bytes.len() > own.len() && !bytes.starts_with(own) {
            deliver(bytes.slice(own.len()..));
        }
    }
    Ok(())
}

/// One at a time, so that messages keep their order.
async fn send(client: redis::Client, own: [u8; 8], mut rx: mpsc::Receiver<Bytes>) {
    let mut connection = None;
    loop {
        let message = match timeout(HEARTBEAT, rx.recv()).await {
            Ok(Some(message)) => message,
            Ok(None) => return,
            Err(_) => Bytes::new(),
        };
        let payload = [&own[..], &message].concat();
        // The first try may find that Redis restarted since the last message.
        for _ in 0..2 {
            if connection.is_none() {
                connection = client.get_multiplexed_async_connection().await.ok();
            }
            let Some(open) = &mut connection else {
                // Late messages would confuse more than missing ones.
                while rx.try_recv().is_ok() {}
                sleep(RETRY).await;
                break;
            };
            match redis::cmd("PUBLISH").arg(CHANNEL).arg(&payload).query_async::<()>(open).await {
                Ok(()) => break,
                Err(error) => {
                    connection = None;
                    // After a timeout it may have arrived, and sending it twice would be worse.
                    if error.is_timeout() {
                        break;
                    }
                }
            }
        }
    }
}
