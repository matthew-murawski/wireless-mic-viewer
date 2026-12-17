import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import type { Source, WavInfo } from "./source";

export const desktopSource: Source = {
  kind: "desktop",
  listDir: (path) => invoke<{ name: string; isDir: boolean }[]>("list_dir", { path }),
  readText: (path) => invoke<string | null>("read_text", { path }),
  writeText: (path, contents) => invoke<void>("write_text", { path, contents }),
  userName: () => invoke<string>("user_name"),
  pickFolder: async (title) => {
    const picked = await open({ directory: true, multiple: false, title });
    return typeof picked === "string" ? picked : null;
  },
  wavInfo: (path) => invoke<WavInfo>("wav_info", { path }),
  spectrogram: async (path, req) => {
    const buf = await invoke<ArrayBuffer>("spectrogram", { path, ...req });
    return new Uint8Array(buf);
  },
  audio: async (path, channel, t0, t1) => {
    const buf = await invoke<ArrayBuffer>("read_audio", { path, channel, t0, t1 });
    return new Float32Array(buf);
  }
};
