//! WAV reading and spectrogram tiles for the wireless mic viewer.

pub mod spectrogram;
pub mod wav;

pub use spectrogram::{spectrogram_tile, TileRequest, DB_FLOOR};
pub use wav::{WavFile, WavInfo};
