//! Reads one channel of a WAV file as f32 samples, a range at a time, without loading the file.
//!
//! Handles PCM 8/16/24/32-bit, IEEE float 32/64-bit and WAVE_FORMAT_EXTENSIBLE. Multi-channel files
//! give their first channel (the wireless recordings are one mono file per mic).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SampleFormat {
    Int,
    Float,
}

#[derive(Clone, Debug)]
pub struct WavInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub bits_per_sample: u16,
    pub frames: u64,
}

impl WavInfo {
    pub fn duration(&self) -> f64 {
        self.frames as f64 / self.sample_rate as f64
    }
}

#[derive(Clone, Debug)]
pub struct WavFile {
    pub path: PathBuf,
    pub info: WavInfo,
    format: SampleFormat,
    data_offset: u64,
    block_align: u64,
}

fn u16_at(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}
fn u32_at(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

impl WavFile {
    pub fn open(path: &Path) -> Result<WavFile, String> {
        let err = |m: &str| format!("{}: {}", path.display(), m);
        let mut f = File::open(path).map_err(|e| err(&e.to_string()))?;
        let file_len = f.metadata().map_err(|e| err(&e.to_string()))?.len();
        let mut head = [0u8; 12];
        f.read_exact(&mut head).map_err(|_| err("too short to be a WAV file"))?;
        if &head[0..4] != b"RIFF" || &head[8..12] != b"WAVE" {
            return Err(err("not a RIFF/WAVE file"));
        }
        let mut fmt: Option<(SampleFormat, u16, u32, u16, u16)> = None;
        let mut pos = 12u64;
        loop {
            let mut ch = [0u8; 8];
            if f.read_exact(&mut ch).is_err() {
                return Err(err("no audio data chunk"));
            }
            let id = [ch[0], ch[1], ch[2], ch[3]];
            let size = u32_at(&ch, 4) as u64;
            pos += 8;
            if &id == b"fmt " {
                let mut b = vec![0u8; size.max(16) as usize];
                f.read_exact(&mut b[..size as usize]).map_err(|_| err("broken fmt chunk"))?;
                let mut tag = u16_at(&b, 0);
                let channels = u16_at(&b, 2);
                let rate = u32_at(&b, 4);
                let align = u16_at(&b, 12);
                let bits = u16_at(&b, 14);
                if tag == 0xFFFE && size >= 26 {
                    tag = u16_at(&b, 24);
                }
                let format = match tag {
                    1 => SampleFormat::Int,
                    3 => SampleFormat::Float,
                    _ => return Err(err(&format!("unsupported WAV encoding (format {})", tag))),
                };
                let ok = match format {
                    SampleFormat::Int => matches!(bits, 8 | 16 | 24 | 32),
                    SampleFormat::Float => matches!(bits, 32 | 64),
                };
                if !ok || channels == 0 || rate == 0 {
                    return Err(err(&format!("unsupported WAV layout ({} bits, {} channels)", bits, channels)));
                }
                fmt = Some((format, channels, rate, align, bits));
                pos += size;
            } else if &id == b"data" {
                let (format, channels, rate, align, bits) = fmt.ok_or_else(|| err("data chunk before fmt chunk"))?;
                let block = if align > 0 { align as u64 } else { channels as u64 * bits as u64 / 8 };
                // Some recorders leave the size as 0 or 0xFFFFFFFF; trust the file length then.
                let available = file_len.saturating_sub(pos);
                let bytes = if size == 0 || size == 0xFFFF_FFFF || size > available { available } else { size };
                return Ok(WavFile {
                    path: path.to_path_buf(),
                    info: WavInfo { sample_rate: rate, channels, bits_per_sample: bits, frames: bytes / block },
                    format,
                    data_offset: pos,
                    block_align: block,
                });
            } else {
                pos += size;
            }
            if size % 2 == 1 {
                pos += 1;
            }
            f.seek(SeekFrom::Start(pos)).map_err(|e| err(&e.to_string()))?;
        }
    }

    /// Samples `start..start+len` of one channel (from 0; clamped to the last). Frames before 0 or
    /// past the end read as 0.
    pub fn read(&self, file: &mut File, start: i64, len: usize, channel: u16) -> Result<Vec<f32>, String> {
        let mut out = vec![0f32; len];
        let frames = self.info.frames as i64;
        let first = start.max(0);
        let last = (start + len as i64).min(frames);
        if last <= first {
            return Ok(out);
        }
        let n = (last - first) as usize;
        let mut buf = vec![0u8; n * self.block_align as usize];
        file.seek(SeekFrom::Start(self.data_offset + first as u64 * self.block_align))
            .map_err(|e| e.to_string())?;
        file.read_exact(&mut buf).map_err(|e| format!("{}: {}", self.path.display(), e))?;
        let skip = (first - start) as usize;
        let ba = self.block_align as usize;
        let bits = self.info.bits_per_sample;
        let ch_off = channel.min(self.info.channels - 1) as usize * (bits as usize / 8);
        for i in 0..n {
            let b = &buf[i * ba + ch_off..];
            out[skip + i] = match (self.format, bits) {
                (SampleFormat::Int, 8) => (b[0] as f32 - 128.0) / 128.0,
                (SampleFormat::Int, 16) => i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0,
                (SampleFormat::Int, 24) => (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8388608.0,
                (SampleFormat::Int, 32) => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2147483648.0,
                (SampleFormat::Float, 32) => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                (SampleFormat::Float, 64) => f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]) as f32,
                _ => 0.0,
            };
        }
        Ok(out)
    }

    pub fn open_data(&self) -> Result<File, String> {
        File::open(&self.path).map_err(|e| format!("{}: {}", self.path.display(), e))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// Writes a 16-bit mono WAV, with an extra LIST chunk before the data to exercise chunk skipping.
    pub fn write_wav16(path: &Path, rate: u32, samples: &[f32]) {
        let mut f = File::create(path).unwrap();
        let data_len = (samples.len() * 2) as u32;
        let list = b"LIST\x05\x00\x00\x00abcde\x00";
        f.write_all(b"RIFF").unwrap();
        f.write_all(&(4 + 24 + list.len() as u32 + 8 + data_len).to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&rate.to_le_bytes()).unwrap();
        f.write_all(&(rate * 2).to_le_bytes()).unwrap();
        f.write_all(&2u16.to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(list).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        for s in samples {
            f.write_all(&((s * 32767.0) as i16).to_le_bytes()).unwrap();
        }
    }

    #[test]
    fn reads_header_and_ranges() {
        let dir = std::env::temp_dir().join("micdsp_wav_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.wav");
        let samples: Vec<f32> = (0..1000).map(|i| (i as f32 / 1000.0) - 0.5).collect();
        write_wav16(&p, 48000, &samples);
        let w = WavFile::open(&p).unwrap();
        assert_eq!(w.info.sample_rate, 48000);
        assert_eq!(w.info.frames, 1000);
        let mut f = w.open_data().unwrap();
        let r = w.read(&mut f, -2, 5, 0).unwrap();
        assert_eq!(r[0], 0.0);
        assert_eq!(r[1], 0.0);
        assert!((r[2] - samples[0]).abs() < 1e-3);
        let tail = w.read(&mut f, 998, 4, 0).unwrap();
        assert!((tail[1] - samples[999]).abs() < 1e-3);
        assert_eq!(tail[2], 0.0);
    }
}
