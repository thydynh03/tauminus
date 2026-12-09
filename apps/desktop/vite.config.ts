// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from "node:child_process";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { grammarTables } from "./scripts/grammar-tables.ts";

// Port and watch settings follow the Tauri Vite template: the Tauri CLI
// expects a fixed dev server port and rebuilds Rust on its own.
function revision(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

// Fork-only measurement of repeated scroll notices in the pinned xterm build.
function stableScrollProbe(): Plugin {
  return {
    name: "tauminus-stable-scroll-probe",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!/\/@xterm\/xterm\/lib\/xterm\.m?js$/u.test(id)) return;
      const dispatch = "this._onScroll.fire({position:this._bufferService.buffer.ydisp})";
      if (code.indexOf(dispatch) === -1 || code.indexOf(dispatch) !== code.lastIndexOf(dispatch))
        throw new Error("Pinned xterm scroll event changed");
      const emit = [
        "this._stableBuffer!==this._bufferService.buffer",
        "this._stablePosition!==this._bufferService.buffer.ydisp",
        "this._bufferService.isUserScrolling",
        "this.options.screenReaderMode",
        "this._selectionService?._model.selectionStart",
      ].join("||");
      const advance = [
        "this._stableBuffer=this._bufferService.buffer",
        "this._stablePosition=this._bufferService.buffer.ydisp",
        "this._onScroll.fire({position:this._stablePosition})",
      ].join(",");
      return code.replace(dispatch, `((${emit})&&(${advance}))`);
    },
  };
}

export default defineConfig({
  define: { TAUMINUS_BUILD_REVISION: JSON.stringify(revision()) },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    grammarTables(),
    process.env.VITE_TAUMINUS_BENCH === "1" ? stableScrollProbe() : undefined,
  ],
  resolve: {
    tsconfigPaths: true,
  },
  clearScreen: false,
  // The player worker's packages, and the editor's, which load on first use,
  // bundled when the dev server starts: found later, when a worker first loads
  // or a file first opens, they make Vite reload the page. Development only;
  // the build still splits them into chunks loaded on demand.
  optimizeDeps: {
    include: [
      "@xterm/headless",
      "@xterm/addon-serialize",
      "@xterm/addon-unicode11",
      "@codemirror/commands",
      "@codemirror/language",
      "@codemirror/search",
      "@codemirror/state",
      "@codemirror/view",
      "@lezer/highlight",
      "@codemirror/lang-css",
      "@codemirror/lang-go",
      "@codemirror/lang-html",
      "@codemirror/lang-javascript",
      "@codemirror/lang-json",
      "@codemirror/lang-markdown",
      "@codemirror/lang-python",
      "@codemirror/lang-rust",
      "@codemirror/lang-sql",
      "@codemirror/lang-yaml",
      "@codemirror/legacy-modes/mode/shell",
      "@codemirror/legacy-modes/mode/toml",
    ],
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    sourcemap: true,
    // A size budget rather than a silenced warning: the app loads from disk,
    // so the cost is parse time, and growth past 800 kB should be noticed.
    chunkSizeWarningLimit: 800,
  },
});
