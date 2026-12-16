//! Writes one spectrogram tile as a PGM, for checking a recording by eye:
//! cargo run --release --example tile -- FILE.wav T0 T1 WIDTH HEIGHT OUT.pgm [CHANNEL]
use micdsp::{spectrogram_tile, TileRequest, WavFile};
use std::io::Write;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let wav = WavFile::open(std::path::Path::new(&a[1])).expect("open");
    println!("{:?}", wav.info);
    let (w, h) = (a[4].parse().unwrap(), a[5].parse().unwrap());
    let req = TileRequest {
        t0: a[2].parse().unwrap(),
        t1: a[3].parse().unwrap(),
        width: w,
        height: h,
        fmax: 20000.0,
        window: if wav.info.sample_rate > 48000 { 1024 } else { 512 },
        zero_pad: 4,
        channel: a.get(7).map(|c| c.parse().unwrap()).unwrap_or(0),
    };
    let started = std::time::Instant::now();
    let tile = spectrogram_tile(&wav, &req).expect("tile");
    println!("tile {}x{} in {:?}", w, h, started.elapsed());
    let mut f = std::fs::File::create(&a[6]).unwrap();
    write!(f, "P5\n{} {}\n255\n", w, h).unwrap();
    f.write_all(&tile).unwrap();
}
