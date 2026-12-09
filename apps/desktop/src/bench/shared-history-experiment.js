// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Fork-only experiment against the pinned xterm.js build.
export function installSharedHistory(terminal) {
  const service = terminal._core._bufferService;
  const prototype = Object.getPrototypeOf(service);
  const sample = service.buffer.lines.get(0);
  const row = Object.getPrototypeOf(sample);
  if (prototype.sharedHistoryInstalled) return;
  prototype.sharedHistoryInstalled = true;

  const scroll = prototype.scroll;
  const resize = prototype.resize;
  const reset = prototype.reset;
  const clone = row.clone;
  const copyFrom = row.copyFrom;
  const tables = new WeakMap();
  let recycledRow;
  const stats = globalThis.sharedHistoryStats = {shared: 0, reused: 0};

  function isEmpty(metadata) {
    for (const key in metadata) return false;
    return true;
  }

  function tableFor(lines) {
    let table = tables.get(lines);
    if (!table) {
      table = new Map();
      tables.set(lines, table);
    }
    return table;
  }

  function intern(line, lines) {
    if (!isEmpty(line._combined) || !isEmpty(line._extendedAttrs)) return line;
    const data = line._data;
    if (!data.length) return line;
    // This is only the candidate index. Compare every cell and the wrap flag
    // before sharing anything. Collisions keep the latest candidate.
    const key = data[0] ^ data[1] ^ (data[2] << 3) ^ (data[data.length - 3] << 7);
    const table = tableFor(lines);
    const candidate = table.get(key);
    if (candidate && candidate.isWrapped === line.isWrapped && candidate.length === line.length) {
      const other = candidate._data;
      let offset = 0;
      while (offset < data.length && data[offset] === other[offset]) offset++;
      if (offset === data.length) return candidate;
    }
    if (!table.has(key) && table.size === 64) table.delete(table.keys().next().value);
    table.set(key, line);
    return line;
  }

  row.clone = function () {
    if (!recycledRow) return clone.call(this);
    const available = recycledRow;
    recycledRow = undefined;
    available.copyFrom(this);
    return available;
  };

  row.copyFrom = function (source) {
    if (this.length === source.length && isEmpty(this._combined) && isEmpty(this._extendedAttrs) &&
        isEmpty(source._combined) && isEmpty(source._extendedAttrs)) {
      this._data.set(source._data);
      this.isWrapped = source.isWrapped;
      return;
    }
    return copyFrom.call(this, source);
  };

  // Kept in the experiment to check native RSS in a sustained full-screen
  // scroll. Resize restores unique rows before xterm may edit old lines.
  function detachHistory(buffer) {
    if (!tables.has(buffer.lines)) return;
    for (let i = 0; i < buffer.ybase; i++) {
      const line = buffer.lines.get(i);
      if (line) buffer.lines.set(i, clone.call(line));
    }
    tables.delete(buffer.lines);
  }

  prototype.resize = function (...args) {
    detachHistory(this.buffers.normal);
    return resize.apply(this, args);
  };

  prototype.reset = function (...args) {
    if (this.buffers) detachHistory(this.buffers.normal);
    return reset.apply(this, args);
  };

  prototype.scroll = function (attrs, wrapped) {
    const buffer = this.buffer;
    const lines = buffer.lines;
    const top = buffer.ybase;
    if (buffer !== this.buffers.normal || buffer.scrollTop !== 0 ||
        top + buffer.scrollBottom !== lines.length - 1 ||
        lines.maxLength <= lines.length - top || (lines.isFull && top === 0)) {
      return scroll.call(this, attrs, wrapped);
    }

    const leaving = lines.get(top);
    const archived = intern(leaving, lines);
    const full = lines.isFull;
    if (archived !== leaving) {
      lines.set(top, archived);
      stats.shared++;
      stats.reused++;
    }
    if (full) {
      // An archive row may be referenced more than once. Give the stock
      // recycle path an exclusively owned line to clear and reuse.
      lines.set(0, archived === leaving ? clone.call(leaving) : leaving);
    } else if (archived !== leaving) {
      recycledRow = leaving;
    }
    try {
      return scroll.call(this, attrs, wrapped);
    } finally {
      recycledRow = undefined;
    }
  };
}

export function installCoalescedViewport(terminal) {
  const viewport = terminal._core._viewport;
  if (!viewport || typeof viewport._sync !== "function") throw new Error(
    "viewport _sync missing: " + Object.keys(terminal._core).join(" ")
  );
  const sync = viewport._sync;
  let scheduled = false;
  let lastPosition;
  const stats = globalThis.viewportStats ??= { sync: 0, queued: 0 };
  viewport._sync = function (position) {
    if (position !== undefined) return sync.call(this, position);
    lastPosition = this._bufferService.buffer.ydisp;
    if (scheduled) return;
    scheduled = true;
    stats.queued++;
    this._renderService.addRefreshCallback(() => {
      scheduled = false;
      stats.sync++;
      sync.call(this, lastPosition);
    });
  };
}

const rendering = {cacheHit:0, cacheMiss:0};
export function installRowCache(term) {
  const core = term._core;
  const renderer = core._renderService._renderer.value;
  const factory = renderer._rowFactory;
  const create = factory.createRow;
  const cache = [];
  factory.createRow = function (line, absoluteRow, cursor, style, inactive, x, blink, width, widthCache, linkStart, linkEnd) {
    const row = absoluteRow - core._bufferService.buffer.ydisp;
    const eligible = !cursor && linkStart === -1 && linkEnd === -1 &&
      !factory._selectionStart && !factory._selectionEnd &&
      !Object.keys(line._combined).length && !Object.keys(line._extendedAttrs).length;
    const existing = cache[row];
    if (eligible && existing && existing.colors === factory._themeService.colors &&
        existing.width === width && existing.data.length === line._data.length &&
        existing.data.every((cell,i)=>cell===line._data[i])) {
      rendering.cacheHit++;
      return existing.nodes;
    }
    const nodes = create.call(this,line,absoluteRow,cursor,style,inactive,x,blink,width,widthCache,linkStart,linkEnd);
    if (eligible) cache[row] = {data:line._data.slice(), colors:factory._themeService.colors,width,nodes};
    else cache[row] = undefined;
    rendering.cacheMiss++;
    return nodes;
  };
  for (const row of renderer._rowElements) {
    const replace = row.replaceChildren;
    row.replaceChildren = function (...nodes) {
      if (this.childNodes.length === nodes.length &&
          nodes.every((node,i)=>this.childNodes[i]===node)) return;
      replace.call(this,...nodes);
    };
  }
}

