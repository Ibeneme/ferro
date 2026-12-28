//! The part of the cache that machines share, stored in Redis.
//!
//! `ferro:tags` holds, for each invalidated tag, a version that only ever grows (its time in
//! microseconds). Every machine asks once a second for versions newer than the last it saw,
//! so nothing is missed after a lost connection.
use crate::cache::Versions;
use redis::{AsyncCommands, Script, aio::ConnectionManager, aio::ConnectionManagerConfig};
use std::{collections::HashSet, sync::Mutex, time::Duration};

const TAGS: &str = "ferro:tags";
/// Entries never live longer than this, so older tag versions are not needed.
pub const MAX_AGE: u64 = 7 * 24 * 60 * 60;

const INVALIDATE: &str = r"
local t = redis.call('TIME')
local now = t[1] * 1000000 + t[2]
local last = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')[2]
if last and tonumber(last) >= now then now = tonumber(last) + 1 end
for _, tag in ipairs(ARGV) do redis.call('ZADD', KEYS[1], string.format('%.0f', now), tag) end
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, string.format('%.0f', now - 30 * 24 * 3600 * 1000000))
return string.format('%.0f', now)";

pub struct Shared {
    connection: ConnectionManager,
    /// Pages of different builds differ, so each build has its own entries.
    build: String,
    /// Tags that could not be sent while Redis was away.
    unsent: Mutex<HashSet<String>>,
}

impl Shared {
    pub fn new(url: &str, build: String) -> redis::RedisResult<Self> {
        let config = ConnectionManagerConfig::new()
            .set_connection_timeout(Some(Duration::from_secs(2)))
            .set_response_timeout(Some(Duration::from_secs(1)))
            .set_number_of_retries(1);
        let connection = redis::Client::open(url)?.get_connection_manager_lazy(config)?;
        Ok(Self { connection, build, unsent: Default::default() })
    }

    fn key(&self, key: &str) -> String {
        format!("ferro:{}:{key}", self.build)
    }

    /// A saved entry, if any, and the current versions of its tags.
    pub async fn get(&self, key: &str, tags: &[String]) -> redis::RedisResult<(Option<Vec<u8>>, Versions)> {
        let mut pipe = redis::pipe();
        pipe.get(self.key(key));
        for tag in tags {
            pipe.zscore(TAGS, tag);
        }
        let mut values: Vec<redis::Value> = pipe.query_async(&mut self.connection.clone()).await?;
        let entry = redis::from_redis_value(values.remove(0))?;
        let versions = tags.iter().zip(values).map(|(tag, v)| {
            let version: Option<f64> = redis::from_redis_value(v)?;
            Ok((tag.clone(), version.unwrap_or(0.0) as u64))
        });
        Ok((entry, versions.collect::<redis::RedisResult<_>>()?))
    }

    pub async fn set(&self, key: &str, value: Vec<u8>, seconds: u64) -> redis::RedisResult<()> {
        self.connection.clone().set_ex(self.key(key), value, seconds.min(MAX_AGE)).await
    }

    /// Tells all machines, and returns the tags' new version. Kept for later when Redis is away.
    pub async fn invalidate(&self, tags: &[String]) -> redis::RedisResult<u64> {
        let script = Script::new(INVALIDATE);
        let mut call = script.key(TAGS);
        for tag in tags {
            call.arg(tag);
        }
        let result: redis::RedisResult<String> = call.invoke_async(&mut self.connection.clone()).await;
        match result {
            Ok(version) => Ok(version.parse().unwrap_or_default()),
            Err(error) => {
                self.unsent.lock().unwrap().extend(tags.iter().cloned());
                Err(error)
            }
        }
    }

    /// Sends what could not be sent before, then returns the versions newer than `after`.
    pub async fn news(&self, after: u64) -> redis::RedisResult<Versions> {
        let unsent: Vec<String> = self.unsent.lock().unwrap().drain().collect();
        if !unsent.is_empty() {
            self.invalidate(&unsent).await?;
        }
        let found: Vec<(String, f64)> =
            self.connection.clone().zrangebyscore_withscores(TAGS, format!("({after}"), "+inf").await?;
        Ok(found.into_iter().map(|(tag, version)| (tag, version as u64)).collect())
    }
}
