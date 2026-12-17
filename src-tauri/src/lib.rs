//! The desktop shell of the wireless mic viewer: file access (and saving reviews), WAV info, spectrogram tiles and audio.
//! The data folders are chosen at runtime, so the app uses these few commands instead of a scoped
//! file-system plugin.

use micdsp::{spectrogram_tile, TileRequest, WavFile};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    is_dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WavSummary {
    sample_rate: u32,
    channels: u16,
    bits_per_sample: u16,
    frames: u64,
    duration: f64,
}

/// Parsed WAV headers, so each tile request skips re-reading the header.
#[derive(Default)]
struct Headers(Mutex<HashMap<String, Arc<WavFile>>>);

impl Headers {
    fn get(&self, path: &str) -> Result<Arc<WavFile>, String> {
        if let Some(w) = self.0.lock().unwrap().get(path) {
            return Ok(w.clone());
        }
        let w = Arc::new(WavFile::open(Path::new(path))?);
        self.0.lock().unwrap().insert(path.to_string(), w.clone());
        Ok(w)
    }
}

fn to_error(path: &Path, error: std::io::Error) -> String {
    format!("{}: {}", path.display(), error)
}

#[tauri::command]
fn read_text(path: String) -> Result<Option<String>, String> {
    let p = PathBuf::from(&path);
    match fs::read(&p) {
        // Label files from other tools are not always UTF-8; read them leniently.
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(to_error(&p, e)),
    }
}

/// Writes a text file (a review), making its folder if needed. The text goes to a temporary file first
/// and is then renamed over the old one, so a crash never leaves half a file.
#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| to_error(dir, e))?;
    }
    let tmp = p.with_extension("tmp");
    fs::write(&tmp, contents.as_bytes()).map_err(|e| to_error(&tmp, e))?;
    fs::rename(&tmp, &p).map_err(|e| to_error(&p, e))
}

/// The signed-in user's name, to sign notes and edits.
#[tauri::command]
fn user_name() -> String {
    std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
}

#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let p = PathBuf::from(&path);
    let entries = match fs::read_dir(&p) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(to_error(&p, e)),
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        out.push(DirEntry { name, is_dir });
    }
    Ok(out)
}

#[tauri::command]
fn wav_info(path: String, headers: State<'_, Headers>) -> Result<WavSummary, String> {
    let w = headers.get(&path)?;
    let i = &w.info;
    Ok(WavSummary {
        sample_rate: i.sample_rate,
        channels: i.channels,
        bits_per_sample: i.bits_per_sample,
        frames: i.frames,
        duration: i.duration(),
    })
}

/// One spectrogram tile as raw bytes (height × width, top row first). Runs off the main thread,
/// so the viewer can ask for many tiles at once.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn spectrogram(
    path: String,
    t0: f64,
    t1: f64,
    width: usize,
    height: usize,
    fmax: f64,
    window: usize,
    zero_pad: usize,
    channel: u16,
    headers: State<'_, Headers>,
) -> Result<Response, String> {
    let w = headers.get(&path)?;
    let tile = spectrogram_tile(&w, &TileRequest { t0, t1, width, height, fmax, window, zero_pad, channel })?;
    Ok(Response::new(tile))
}

/// One channel's samples from `t0` to `t1` seconds as little-endian f32, for playback.
#[tauri::command(async)]
fn read_audio(path: String, channel: u16, t0: f64, t1: f64, headers: State<'_, Headers>) -> Result<Response, String> {
    let w = headers.get(&path)?;
    let sr = w.info.sample_rate as f64;
    let start = (t0 * sr).floor() as i64;
    let len = (((t1 - t0).clamp(0.0, 600.0)) * sr).ceil() as usize;
    let mut file = w.open_data()?;
    let samples = w.read(&mut file, start, len, channel)?;
    let mut bytes = Vec::with_capacity(samples.len() * 4);
    for s in samples {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    Ok(Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Headers::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![read_text, write_text, user_name, list_dir, wav_info, spectrogram, read_audio])
        .run(tauri::generate_context!())
        .expect("error while running Wireless Mic Viewer");
}
