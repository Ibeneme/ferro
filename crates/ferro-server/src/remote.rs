//! Fetches pictures from other websites, but only from hosts that the app lists in `images.remote`.
//!
//! Visitors choose the address, so it must never lead into the private network: names are looked up
//! here, private addresses are refused, and each redirect is checked again.
use crate::BoxError;
use bytes::Bytes;
use http_body_util::{BodyExt, Empty, Limited};
use hyper::{Request, Uri, client::conn::http1, header};
use hyper_util::rt::TokioIo;
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    sync::Semaphore,
    time::timeout,
};
use tokio_rustls::{TlsConnector, rustls};

const MAX_BYTES: usize = 25 * 1024 * 1024;
const LIMIT: Duration = Duration::from_secs(10);

struct Host {
    name: String,
    port: u16,
    https: bool,
    /// Written with http:// or https://, which allows addresses in the private network.
    trusted: bool,
}

pub struct Remote {
    hosts: Vec<Host>,
    tls: TlsConnector,
    slots: Semaphore,
}

impl Remote {
    pub fn new(hosts: &[String]) -> Result<Self, BoxError> {
        let parse = |entry: &String| -> Option<Host> {
            let trusted = entry.contains("://");
            let uri: Uri = if trusted { entry.parse() } else { format!("https://{entry}").parse() }.ok()?;
            let https = uri.scheme_str() == Some("https");
            let port = uri.port_u16().unwrap_or(if https { 443 } else { 80 });
            Some(Host { name: uri.host()?.to_ascii_lowercase(), port, https, trusted })
        };
        let hosts =
            hosts.iter().map(|h| parse(h).ok_or_else(|| format!("images.remote: \"{h}\" is not a host").into()));
        let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        // aws-lc-rs also has post-quantum algorithms, but needs CMake and more tools to build.
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let tls = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(Self {
            hosts: hosts.collect::<Result<_, BoxError>>()?,
            tls: TlsConnector::from(Arc::new(tls)),
            slots: Semaphore::new(8),
        })
    }

    fn find(&self, uri: &Uri) -> Option<&Host> {
        let https = uri.scheme_str()? == "https";
        let port = uri.port_u16().unwrap_or(if https { 443 } else { 80 });
        if uri.authority()?.as_str().contains('@') {
            return None;
        }
        let name = uri.host()?;
        self.hosts.iter().find(|h| h.https == https && h.port == port && h.name.eq_ignore_ascii_case(name))
    }

    pub fn allows(&self, url: &str) -> bool {
        url.parse().is_ok_and(|uri| self.find(&uri).is_some())
    }

    pub async fn fetch(&self, url: &str) -> Result<Bytes, BoxError> {
        let _slot = self.slots.acquire().await?;
        timeout(LIMIT, self.follow(url.parse()?)).await.map_err(|_| "it took too long")?
    }

    async fn follow(&self, mut uri: Uri) -> Result<Bytes, BoxError> {
        for _ in 0..4 {
            let host = self.find(&uri).ok_or_else(|| format!("{uri} is not in images.remote"))?;
            let name = host.name.trim_matches(['[', ']']);
            let addresses: Vec<SocketAddr> = tokio::net::lookup_host((name, host.port))
                .await?
                .filter(|a| host.trusted || is_public(a.ip()))
                .collect();
            if addresses.is_empty() {
                return Err("the host has no public address".into());
            }
            let stream = TcpStream::connect(&*addresses).await?;
            let response = if host.https {
                let name = rustls::pki_types::ServerName::try_from(name.to_owned())?;
                request(&uri, self.tls.connect(name, stream).await?).await?
            } else {
                request(&uri, stream).await?
            };
            if response.status().is_redirection() {
                let to = response.headers().get(header::LOCATION).ok_or("a redirect without an address")?.to_str()?;
                uri = if to.starts_with('/') && !to.starts_with("//") {
                    let authority = uri.authority().ok_or("no host")?.clone();
                    let scheme = uri.scheme().ok_or("no scheme")?.clone();
                    Uri::builder().scheme(scheme).authority(authority).path_and_query(to).build()?
                } else {
                    to.parse()?
                };
                continue;
            }
            if !response.status().is_success() {
                return Err(format!("it answered {}", response.status()).into());
            }
            return Ok(Limited::new(response.into_body(), MAX_BYTES).collect().await?.to_bytes());
        }
        Err("too many redirects".into())
    }
}

async fn request(
    uri: &Uri,
    stream: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
) -> Result<hyper::Response<hyper::body::Incoming>, BoxError> {
    let (mut sender, connection) = http1::handshake(TokioIo::new(stream)).await?;
    tokio::spawn(connection);
    let request = Request::get(uri.path_and_query().map_or("/", |p| p.as_str()))
        .header(header::HOST, uri.authority().ok_or("no host")?.as_str())
        .header(header::ACCEPT, "image/webp,image/png,image/jpeg")
        .header(header::USER_AGENT, "FerroJS")
        .body(Empty::<Bytes>::new())?;
    Ok(sender.send_request(request).await?)
}

fn is_public(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || a == 0
                || a >= 224
                || (a == 100 && b & 0xc0 == 64)
                || (a == 192 && b == 0 && c == 0)
                || (a == 198 && b & 0xfe == 18))
        }
        // Only the range in public use, without the parts that carry an IPv4 address in them.
        IpAddr::V6(ip) => {
            let s = ip.segments();
            let carried = Ipv4Addr::from(((s[1] as u32) << 16) | s[2] as u32);
            s[0] & 0xe000 == 0x2000
                && !(s[0] == 0x2001 && s[1] < 0x200)
                && (s[0] != 0x2002 || is_public(carried.into()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_hosts() {
        let remote = Remote::new(&["img.example.com".into(), "http://localhost:9000".into()]).unwrap();
        for good in ["https://img.example.com/a.jpg", "https://IMG.example.com:443/a?b", "http://localhost:9000/x"] {
            assert!(remote.allows(good), "{good}");
        }
        for bad in [
            "http://img.example.com/a.jpg",
            "https://img.example.com:8443/a",
            "https://img.example.com@evil.example/a",
            "https://user@img.example.com/a",
            "https://img.example.com.evil.example/a",
            "https://evil.example/img.example.com",
            "http://localhost:9001/x",
            "//img.example.com/a",
            "file:///etc/passwd",
            "",
        ] {
            assert!(!remote.allows(bad), "{bad}");
        }
        assert!(Remote::new(&["not a host".into()]).is_err());
    }

    #[test]
    fn private_addresses_are_refused() {
        for bad in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "::ffff:127.0.0.1",
            "fe80::1",
            "fc00::1",
            "fd00:ec2::254",
            "64:ff9b::a00:1",
            "2002:7f00:1::",
            "2001:0:1::",
            "ff02::1",
        ] {
            assert!(!is_public(bad.parse().unwrap()), "{bad}");
        }
        for good in ["1.1.1.1", "93.184.216.34", "2606:4700::1111", "2a00:1450:4001::1"] {
            assert!(is_public(good.parse().unwrap()), "{good}");
        }
    }
}
