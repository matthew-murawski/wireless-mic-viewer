import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Tauri serves the built files from dist/ and, in dev, loads http://localhost:1420.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", outDir: "dist" }
});
