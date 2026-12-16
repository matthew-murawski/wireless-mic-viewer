//! Spectrogram tiles in the style of Audacity's: Hann window, zero padding, linear frequency axis.
//!
//! A tile is `height` rows by `width` columns of bytes, row 0 at the top (highest frequency). Each
//! byte is the level in dB, scaled so 0 is `DB_FLOOR` and 255 is 0 dB full scale. Gain and range
//! are applied by the viewer when it colours the tile, so changing them needs no new tiles.

use crate::wav::WavFile;
use rustfft::{num_complex::Complex, FftPlanner};

/// The quietest level a tile can hold, in dB relative to full scale.
pub const DB_FLOOR: f32 = -160.0;

#[derive(Clone, Debug)]
pub struct TileRequest {
    pub t0: f64,
    pub t1: f64,
    pub width: usize,
    pub height: usize,
    /// Top of the frequency axis, in Hz. Clamped to the Nyquist frequency.
    pub fmax: f64,
    /// Window length in samples (power of two).
    pub window: usize,
    /// Zero padding factor (power of two): FFT length = window × zero_pad.
    pub zero_pad: usize,
    /// Which channel of the file, from 0 (a combined recording holds every mic in one file).
    pub channel: u16,
}

/// Most FFT frames averaged into one column when zoomed out, so wide views still show short calls.
const MAX_FRAMES_PER_COLUMN: usize = 4;
/// Up to this many samples, a tile reads its whole span at once; past it, it reads frame by frame.
const MAX_CONTIGUOUS_READ: usize = 4_000_000;

pub fn spectrogram_tile(wav: &WavFile, req: &TileRequest) -> Result<Vec<u8>, String> {
    let w = req.width.clamp(1, 8192);
    let h = req.height.clamp(1, 4096);
    let window = req.window.clamp(64, 16384).next_power_of_two();
    let nfft = window * req.zero_pad.clamp(1, 16).next_power_of_two();
    let sr = wav.info.sample_rate as f64;
    let fmax = req.fmax.min(sr / 2.0).max(100.0);
    let span = (req.t1 - req.t0).max(1e-6);

    let hann: Vec<f32> = (0..window)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / window as f32).cos())
        .collect();
    let wsum: f32 = hann.iter().sum();
    // Amplitude of a full-scale sine at its bin is wsum / 2, so this makes it read 0 dB.
    let norm = 2.0 / wsum;

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(nfft);
    let mut buf = vec![Complex::new(0f32, 0f32); nfft];
    let mut scratch = vec![Complex::new(0f32, 0f32); fft.get_inplace_scratch_len()];
    let nbins = nfft / 2 + 1;
    let mut power = vec![0f32; nbins];
    let bin_hz = sr / nfft as f64;

    // For each output row, the range of FFT bins it covers (at least one).
    let rows: Vec<(usize, usize)> = (0..h)
        .map(|r| {
            let f_hi = fmax * (h - r) as f64 / h as f64;
            let f_lo = fmax * (h - r - 1) as f64 / h as f64;
            let lo = ((f_lo / bin_hz).round() as usize).min(nbins - 1);
            let hi = ((f_hi / bin_hz).round() as usize).clamp(lo + 1, nbins);
            (lo, hi)
        })
        .collect();

    let samples_per_col = span * sr / w as f64;
    let frames_per_col = ((samples_per_col / window as f64).ceil() as usize).clamp(1, MAX_FRAMES_PER_COLUMN);

    let start_sample = (req.t0 * sr).floor() as i64 - window as i64 / 2;
    let end_sample = (req.t1 * sr).ceil() as i64 + window as i64 / 2;
    let total = (end_sample - start_sample).max(0) as usize;
    let mut file = wav.open_data()?;
    let contiguous = if total <= MAX_CONTIGUOUS_READ { Some(wav.read(&mut file, start_sample, total, req.channel)?) } else { None };

    let mut out = vec![0u8; w * h];
    let mut col_db = vec![0f32; h];
    for x in 0..w {
        power.iter_mut().for_each(|p| *p = 0.0);
        for k in 0..frames_per_col {
            let t = req.t0 + span * (x as f64 + (k as f64 + 0.5) / frames_per_col as f64) / w as f64;
            let first = (t * sr).round() as i64 - window as i64 / 2;
            let frame: Vec<f32> = match &contiguous {
                Some(all) => {
                    let off = first - start_sample;
                    (0..window)
                        .map(|i| {
                            let j = off + i as i64;
                            if j >= 0 && (j as usize) < all.len() { all[j as usize] } else { 0.0 }
                        })
                        .collect()
                }
                None => wav.read(&mut file, first, window, req.channel)?,
            };
            for i in 0..nfft {
                buf[i] = if i < window { Complex::new(frame[i] * hann[i], 0.0) } else { Complex::new(0.0, 0.0) };
            }
            fft.process_with_scratch(&mut buf, &mut scratch);
            for b in 0..nbins {
                power[b] += buf[b].norm_sqr();
            }
        }
        let scale = norm * norm / frames_per_col as f32;
        for (r, &(lo, hi)) in rows.iter().enumerate() {
            let mut best = 0f32;
            for p in &power[lo..hi] {
                if *p > best {
                    best = *p;
                }
            }
            col_db[r] = 10.0 * (best * scale + 1e-20).log10();
        }
        for r in 0..h {
            let v = ((col_db[r] - DB_FLOOR) / -DB_FLOOR).clamp(0.0, 1.0);
            out[r * w + x] = (v * 255.0).round() as u8;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wav::tests::write_wav16;

    fn db_of(byte: u8) -> f32 {
        DB_FLOOR + byte as f32 / 255.0 * -DB_FLOOR
    }

    #[test]
    fn a_tone_lands_on_its_row_at_about_full_scale() {
        let dir = std::env::temp_dir().join("micdsp_spec_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("tone.wav");
        let rate = 48000;
        // 1 s of silence, then 1 s of a 6 kHz sine at half scale.
        let samples: Vec<f32> = (0..rate * 2)
            .map(|i| if i < rate { 0.0 } else { 0.5 * (2.0 * std::f32::consts::PI * 6000.0 * i as f32 / rate as f32).sin() })
            .collect();
        write_wav16(&p, rate as u32, &samples);
        let wav = WavFile::open(&p).unwrap();
        let req = TileRequest { t0: 0.0, t1: 2.0, width: 100, height: 80, fmax: 24000.0, window: 512, zero_pad: 4, channel: 0 };
        let tile = spectrogram_tile(&wav, &req).unwrap();
        assert_eq!(tile.len(), 100 * 80);
        // 6 kHz of 24 kHz from the bottom: row 60 of 80 from the top.
        let row = 80 - 1 - (6000 * 80 / 24000);
        let loud = db_of(tile[row * 100 + 75]);
        assert!((loud - (-6.0)).abs() < 2.0, "tone level {} dB", loud);
        let quiet = db_of(tile[row * 100 + 25]);
        assert!(quiet < -80.0, "silence level {} dB", quiet);
        let off_row = db_of(tile[10 * 100 + 75]);
        assert!(off_row < -50.0, "far from the tone {} dB", off_row);
    }

    #[test]
    fn wide_tiles_read_frame_by_frame() {
        let dir = std::env::temp_dir().join("micdsp_spec_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("short.wav");
        write_wav16(&p, 8000, &vec![0.1; 8000]);
        let wav = WavFile::open(&p).unwrap();
        // Asking for far past the end must still work and give silence there.
        let req = TileRequest { t0: 0.0, t1: 1000.0, width: 50, height: 10, fmax: 4000.0, window: 256, zero_pad: 1, channel: 0 };
        let tile = spectrogram_tile(&wav, &req).unwrap();
        assert_eq!(tile[9 * 50 + 49], 0);
    }

    #[test]
    fn picks_the_requested_channel_of_a_multichannel_file() {
        use std::io::Write;
        let dir = std::env::temp_dir().join("micdsp_spec_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("stereo.wav");
        let rate = 16000u32;
        let n = rate as usize;
        let mut f = std::fs::File::create(&p).unwrap();
        let data_len = (n * 4) as u32;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&(36 + data_len).to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        for v in [16u32.to_le_bytes().to_vec(), 1u16.to_le_bytes().to_vec(), 2u16.to_le_bytes().to_vec(), rate.to_le_bytes().to_vec(), (rate * 4).to_le_bytes().to_vec(), 4u16.to_le_bytes().to_vec(), 16u16.to_le_bytes().to_vec()] {
            f.write_all(&v).unwrap();
        }
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        for i in 0..n {
            let s = (0.5 * (2.0 * std::f32::consts::PI * 4000.0 * i as f32 / rate as f32).sin() * 32767.0) as i16;
            f.write_all(&0i16.to_le_bytes()).unwrap(); // channel 0 silent
            f.write_all(&s.to_le_bytes()).unwrap(); // channel 1 a 4 kHz tone
        }
        drop(f);
        let wav = WavFile::open(&p).unwrap();
        assert_eq!(wav.info.channels, 2);
        let mut req = TileRequest { t0: 0.0, t1: 1.0, width: 10, height: 8, fmax: 8000.0, window: 256, zero_pad: 2, channel: 0 };
        let row = 8 - 1 - 4; // 4 kHz of 8 kHz
        let silent = spectrogram_tile(&wav, &req).unwrap();
        req.channel = 1;
        let tone = spectrogram_tile(&wav, &req).unwrap();
        assert!(db_of(silent[row * 10 + 5]) < -80.0);
        assert!(db_of(tone[row * 10 + 5]) > -12.0);
    }
}
