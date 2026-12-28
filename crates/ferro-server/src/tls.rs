//! HTTPS with certificate files that the app names in `server.https`.
use crate::{BoxError, manifest::Https};
use std::{
    path::Path,
    sync::{Arc, RwLock},
    time::{Duration, SystemTime},
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        self, ServerConfig,
        pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    },
};

const CHECK_EVERY: Duration = Duration::from_secs(10);

pub struct Tls {
    files: Https,
    current: RwLock<Arc<ServerConfig>>,
}

impl Tls {
    pub fn new(files: Https) -> Result<Arc<Self>, BoxError> {
        let current = RwLock::new(Arc::new(load(&files)?));
        Ok(Arc::new(Self { files, current }))
    }

    pub fn acceptor(&self) -> TlsAcceptor {
        self.current.read().unwrap().clone().into()
    }

    /// Certificates last a few months at most, so new files are used without a restart.
    pub async fn watch(self: Arc<Self>) {
        let mut seen = self.changed();
        loop {
            tokio::time::sleep(CHECK_EVERY).await;
            let now = self.changed();
            if now == seen {
                continue;
            }
            match load(&self.files) {
                Ok(new) => {
                    *self.current.write().unwrap() = Arc::new(new);
                    seen = now;
                    tracing::info!("using the new HTTPS certificate");
                }
                // Perhaps only one of the two files has been replaced so far.
                Err(error) => tracing::warn!(%error, "the new HTTPS certificate cannot be used; keeping the old one"),
            }
        }
    }

    fn changed(&self) -> [Option<SystemTime>; 2] {
        [&self.files.cert, &self.files.key].map(|f| std::fs::metadata(f).and_then(|m| m.modified()).ok())
    }
}

fn load(files: &Https) -> Result<ServerConfig, BoxError> {
    let wrong = |file: &Path, error: &dyn std::fmt::Display| format!("server.https: {}: {error}", file.display());
    let certs = CertificateDer::pem_file_iter(&files.cert)
        .and_then(|found| found.collect::<Result<Vec<_>, _>>())
        .map_err(|e| wrong(&files.cert, &e))?;
    let key = PrivateKeyDer::from_pem_file(&files.key).map_err(|e| wrong(&files.key, &e))?;
    // See remote.rs.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| format!("server.https: the certificate and key do not work together: {e}"))?;
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok(config)
}
