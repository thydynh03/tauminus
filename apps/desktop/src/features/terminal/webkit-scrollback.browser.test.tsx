// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { expect, test } from "vitest";
import { optimizeWebKitScrollback } from "./webkit-scrollback.ts";

test("a relative scroll during the write callback uses the new history extent", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const terminal = new Terminal({ cols: 12, rows: 4, scrollback: 30, allowProposedApi: true });
  try {
    terminal.open(host);
    optimizeWebKitScrollback(terminal);
    await new Promise<void>((resolve) => {
      terminal.write("line\r\n".repeat(12), () => {
        terminal.scrollLines(-1);
        resolve();
      });
    });
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBeGreaterThan(1);
    expect(buffer.viewportY).toBe(buffer.baseY - 1);
  } finally {
    terminal.dispose();
    host.remove();
  }
});

test("the native recycle hook preserves shared history during subsequent writes", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const options = { cols: 8, rows: 3, scrollback: 12, allowProposedApi: true };
  const control = new Terminal(options);
  const candidate = new Terminal(options);
  try {
    control.open(host);
    candidate.open(host);
    optimizeWebKitScrollback(candidate);
    const terminals = [control, candidate];
    const output = "a".repeat(400) + "\u001b[1;8H\u001b[1J" + "\r\nunique 界";
    await Promise.all(
      terminals.map((terminal) => new Promise<void>((resolve) => terminal.write(output, resolve))),
    );
    const [expected, actual] = terminals.map((terminal) => {
      const buffer = terminal.buffer.active;
      return Array.from({ length: buffer.length }, (_, index) => {
        const line = buffer.getLine(index);
        return [line?.isWrapped, line?.translateToString()];
      });
    });
    expect(actual).toEqual(expected);
  } finally {
    control.dispose();
    candidate.dispose();
    host.remove();
  }
});
