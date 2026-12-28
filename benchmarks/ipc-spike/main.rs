//! IPC spike driver (std only). Build: rustc -O main.rs -o target-spike && ./target-spike
//! Prints one CSV row per run; it measures transport + codec cost, not Ferro itself.
use std::io::{Read, Write};
use std::net::TcpListener;
use std::os::unix::net::UnixListener;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

type Io = (Box<dyn Read>, Box<dyn Write>);
const ROUNDS: usize = 3;
const WINDOW: usize = 64;
const CHUNKS: u32 = 4096; // x 64 KiB = 256 MiB

fn start(transport: &str, codec: &str) -> (Child, Io) {
    let mut cmd = Command::new("node");
    cmd.args(["worker.mjs", transport, codec]);
    match transport {
        "stdio" => {
            let mut c = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
            let io: Io = (Box::new(c.stdout.take().unwrap()), Box::new(c.stdin.take().unwrap()));
            (c, io)
        }
        "uds" => {
            let path = std::env::temp_dir().join(format!("ferro-spike-{}.sock", std::process::id()));
            let _ = std::fs::remove_file(&path);
            let l = UnixListener::bind(&path).unwrap();
            let c = cmd.arg(&path).spawn().unwrap();
            let s = l.accept().unwrap().0;
            let _ = std::fs::remove_file(&path);
            (c, (Box::new(s.try_clone().unwrap()), Box::new(s)))
        }
        _ => {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let c = cmd.arg(l.local_addr().unwrap().port().to_string()).spawn().unwrap();
            let s = l.accept().unwrap().0;
            s.set_nodelay(true).unwrap();
            (c, (Box::new(s.try_clone().unwrap()), Box::new(s)))
        }
    }
}

fn request(id: u32, codec: &str) -> Vec<u8> {
    let headers: Vec<(String, String)> =
        (0..12).map(|i| (format!("x-header-{i}"), format!("value-{i}-abcdefghijklmnopqrstuvwxyz"))).collect();
    let mut p = Vec::new();
    if codec == "json" {
        let hs: Vec<String> = headers.iter().map(|(k, v)| format!("[\"{k}\",\"{v}\"]")).collect();
        let s = format!(
            "{{\"id\":{id},\"method\":\"GET\",\"url\":\"/products/42?ref=home\",\"routeId\":\"products.id\",\"headers\":[{}]}}",
            hs.join(",")
        );
        p.extend(s.as_bytes());
    } else {
        let put = |p: &mut Vec<u8>, s: &str| {
            p.extend((s.len() as u16).to_le_bytes());
            p.extend(s.as_bytes());
        };
        p.extend(id.to_le_bytes());
        for s in ["GET", "/products/42?ref=home", "products.id"] {
            put(&mut p, s);
        }
        p.extend((headers.len() as u16).to_le_bytes());
        for (k, v) in &headers {
            put(&mut p, k);
            put(&mut p, v);
        }
    }
    frame(1, &p)
}

fn frame(kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut f = (payload.len() as u32).to_le_bytes().to_vec();
    f.push(kind);
    f.extend(payload);
    f
}

fn read_frame(r: &mut dyn Read, buf: &mut Vec<u8>) -> usize {
    let mut h = [0u8; 5];
    r.read_exact(&mut h).unwrap();
    let n = u32::from_le_bytes(h[..4].try_into().unwrap()) as usize;
    buf.resize(n, 0);
    r.read_exact(buf).unwrap();
    n
}

fn main() {
    println!("round,transport,codec,p50_us,p99_us,pipelined_rps,stream_mib_s");
    for round in 1..=ROUNDS {
        for transport in ["uds", "tcp", "stdio"] {
            for codec in ["json", "binary"] {
                let (mut child, (mut r, mut w)) = start(transport, codec);
                let mut buf = Vec::new();
                let one = request(7, codec);
                // Warm up the JIT before timing anything.
                for _ in 0..5000 {
                    w.write_all(&one).unwrap();
                    read_frame(&mut *r, &mut buf);
                }
                assert!(buf.len() > 1024 && buf.ends_with(b"aaaa"));

                let mut lat = Vec::new();
                let t = Instant::now();
                while t.elapsed() < Duration::from_millis(1000) {
                    let s = Instant::now();
                    w.write_all(&one).unwrap();
                    read_frame(&mut *r, &mut buf);
                    lat.push(s.elapsed().as_nanos() as f64 / 1000.0);
                }
                lat.sort_by(f64::total_cmp);

                let batch = one.repeat(WINDOW);
                let (t, mut n) = (Instant::now(), 0usize);
                while t.elapsed() < Duration::from_millis(1000) {
                    w.write_all(&batch).unwrap();
                    for _ in 0..WINDOW {
                        read_frame(&mut *r, &mut buf);
                    }
                    n += WINDOW;
                }
                let rps = n as f64 / t.elapsed().as_secs_f64();

                let t = Instant::now();
                w.write_all(&frame(2, &CHUNKS.to_le_bytes())).unwrap();
                let bytes: usize = (0..CHUNKS).map(|_| read_frame(&mut *r, &mut buf)).sum();
                assert_eq!(bytes, CHUNKS as usize * 65536);
                let mib = bytes as f64 / 1048576.0 / t.elapsed().as_secs_f64();

                println!(
                    "{round},{transport},{codec},{:.1},{:.1},{rps:.0},{mib:.0}",
                    lat[lat.len() / 2],
                    lat[lat.len() * 99 / 100]
                );
                drop((r, w));
                child.kill().ok();
                child.wait().unwrap();
            }
        }
    }
}
