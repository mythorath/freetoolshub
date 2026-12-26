(() => {
  'use strict';
  const $ = key => document.getElementById('st-' + key);
  const root = $('work').closest('.stitch');
  const shots = [];
  const sampleWidth = 48;
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  const paper = { letter: [612, 792], a4: [595.28, 841.89] };
  const margin = 26;
  let joins = [], segments = [], breaks = [], manualBreaks = [];
  let width = 0, height = 0, capacity = 0;
  let joinIndex = 0, breakIndex = 0, mode = 'joins';
  let busy = false;

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  async function useSource(file, fn) {
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      image.src = url;
      await image.decode();
      return fn(image);
    } finally {
      image.removeAttribute('src');
      URL.revokeObjectURL(url);
    }
  }

  function white(c) {
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    return ctx;
  }

  // Keep the original row count for one-pixel adjustments, but compare only
  // a narrow luminance profile. Ignore the outer columns, including scrollbars.
  function profile(image, h) {
    const strip = canvas(sampleWidth, h);
    const ctx = white(strip);
    ctx.drawImage(image, 0, 0, sampleWidth, h);
    const rgba = ctx.getImageData(0, 0, sampleWidth, h).data;
    const values = new Uint8Array(sampleWidth * h);
    const detail = new Uint8Array(h);
    for (let y = 0; y < h; y++) {
      let low = 255, high = 0;
      for (let x = 1; x < sampleWidth - 1; x++) {
        const p = y * sampleWidth + x, i = p * 4;
        const gray = (rgba[i] * 3 + rgba[i + 1] * 6 + rgba[i + 2]) / 10;
        values[p] = gray;
        low = Math.min(low, gray);
        high = Math.max(high, gray);
      }
      detail[y] = high - low;
    }
    strip.width = 1;
    return { values, detail };
  }

  function measure(file, img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (w < 8 || h < 8 || w > 16384 || h > 16384 || w * h > 32000000) return null;
    const k = Math.min(1, 540 / w, 2400 / h);
    const thumbnail = canvas(Math.round(w * k) || 1, Math.round(h * k) || 1);
    white(thumbnail).drawImage(img, 0, 0, thumbnail.width, thumbnail.height);
    const thumb = thumbnail.toDataURL('image/jpeg', .93);
    thumbnail.width = 1;
    return { file, w, h, thumb, ...profile(img, h) };
  }

  function distance(a, b, y1, y2) {
    const i = y1 * sampleWidth, j = y2 * sampleWidth;
    let total = 0;
    for (let x = 1; x < sampleWidth - 1; x++) {
      total += Math.abs(a.values[i + x] - b.values[j + x]);
    }
    return total / (sampleWidth - 2);
  }

  // Prefer no cut over guessing. Require matching detail in the middle of
  // the overlap so fixed navigation bars can be discarded on both sides.
  function findJoin(a, b) {
    const keep = { a, b, bottom: 0, top: 0, kind: 'unknown' };
    if (a.w !== b.w) return keep;
    const limit = Math.min(a.h, b.h);
    const candidates = [];
    for (let size = Math.max(16, Math.round(limit * .02)); size <= limit; size++) {
      const skip = a.h - size;
      const samples = Math.min(42, Math.floor(size * .6));
      let bad = 0, signal = 0, loss = 0, low = 255, high = 0;
      for (let j = 0; j < samples; j++) {
        const y = Math.floor(size * (.2 + .6 * (j + .5) / samples));
        const diff = distance(a, b, skip + y, y);
        if (diff > 3.5) {
          bad++;
          if (bad > samples * .12) break;
          continue;
        }
        loss += diff;
        if (b.detail[y] > 10) signal++;
        const v = b.values[y * sampleWidth + 2];
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
      if (bad > samples * .12 || (signal < samples * .14 && high - low < 25)) continue;
      const seam = Math.ceil(size / 2);
      if (distance(a, b, skip + seam, seam) > 4) continue;
      candidates.push({ size, cost: (loss + 10 * bad) / samples });
    }
    candidates.sort((x, y) => x.cost - y.cost);
    if (!candidates.length) return keep;
    const best = candidates[0];
    if (best.size >= limit - 2) return {...keep, kind: 'duplicate'};
    // Repeated patterns and flat colors can have many plausible alignments.
    if (candidates.some(c => Math.abs(c.size - best.size) > 2 && c.cost < best.cost + .18)) return keep;
    return { a, b, bottom: Math.floor(best.size / 2), top: Math.ceil(best.size / 2), kind: 'matched' };
  }

  function rebuildJoins() {
    const old = joins;
    joins = shots.slice(1).map((b, i) => {
      const a = shots[i];
      return old.find(j => j.a === a && j.b === b) || findJoin(a, b);
    });
    for (let i = 1; i < joins.length; i++) {
      // A previously hand-trimmed image may now have a different neighbor.
      if (joins[i - 1].top + joins[i].bottom >= shots[i].h) {
        const fresh = old.includes(joins[i - 1]) ? joins[i] : joins[i - 1];
        fresh.bottom = fresh.top = 0;
        fresh.kind = 'unknown';
      }
    }
    joinIndex = clamp(joinIndex, 0, Math.max(joins.length - 1, 0));
  }

  function calculateSegments() {
    width = Math.min(...shots.map(s => s.w));
    height = 0;
    segments = shots.map((shot, i) => {
      const trim = joins[i - 1]?.top || 0;
      const rows = shot.h - trim - (joins[i]?.bottom || 0);
      const size = Math.max(1, Math.round(rows * width / shot.w));
      const start = height;
      height += size;
      return { shot, trim, rows, size, start, end: height };
    });
  }

  // A quiet horizontal band near the bottom is preferable to a line of text.
  function suggestBreak(end) {
    const min = end - Math.floor(capacity * .09);
    let run = 0;
    for (let y = end; y > min; y--) {
      const segment = segments.find(s => s.end > y);
      const row = segment.trim + Math.floor((y - segment.start) * segment.rows / segment.size);
      run = segment.shot.detail[row] < 8 ? run + 1 : 0;
      if (run >= 5) return y + 2;
    }
    return end;
  }

  function calculatePages(reset) {
    if (reset) {
      manualBreaks = [];
      breakIndex = 0;
    }
    const [pw, ph] = paper[$('size').value];
    capacity = Math.max(1, Math.floor(width * (ph - 2 * margin) / (pw - 2 * margin)));
    breaks = [];
    let start = 0;
    while (start + capacity < height) {
      const max = start + capacity;
      const next = manualBreaks[breaks.length] ?? suggestBreak(max);
      breaks.push(next);
      start = next;
    }
    breakIndex = clamp(breakIndex, 0, Math.max(0, breaks.length - 1));
  }

  function pngSize() {
    // Stay below common single-canvas area and edge limits, including phones.
    const scale = Math.min(1, 16384 / height, 16384 / width, Math.sqrt(16000000 / (width * height)));
    return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
  }

  function drawStack() {
    const stack = $('stack');
    if (stack.children.length !== segments.length ||
        segments.some((s, i) => stack.children[i].shot !== s.shot)) {
      stack.replaceChildren();
      for (const {shot} of segments) {
        const frame = document.createElement('div');
        const image = new Image();
        image.src = shot.thumb;
        image.alt = shot.file.name;
        frame.shot = shot;
        frame.append(image);
        stack.append(frame);
      }
    }
    segments.forEach((s, i) => {
      const frame = stack.children[i];
      frame.style.aspectRatio = width + '/' + s.size;
      frame.firstChild.style.top = (-s.trim * 100 / s.rows) + '%';
      frame.firstChild.style.height = (s.shot.h * 100 / s.rows) + '%';
    });
    $('dims').textContent = width + ' × ' + height + ' px';
  }

  function guides(nextMode, center = true) {
    mode = nextMode;
    const pdf = mode === 'pages';
    $('show-joins').setAttribute('aria-pressed', mode === 'joins');
    $('show-breaks').setAttribute('aria-pressed', pdf);
    $('hide').setAttribute('aria-pressed', mode === 'none');
    $('guides').replaceChildren();
    const index = pdf ? breakIndex : joinIndex;
    const marks = pdf ? breaks : mode === 'joins' ? segments.slice(1).map(s => s.start) : [];
    for (const [i, line] of marks.entries()) {
      const mark = document.createElement('div');
      mark.className = 'st-guide' + (pdf ? ' st-page' : '');
      mark.style.top = line / height * 100 + '%';
      if (i === index) {
        mark.classList.add('st-chosen');
        const badge = document.createElement('span');
        badge.textContent = pdf ? 'p. ' + (i + 1) : (i + 1) + ' / ' + (i + 2);
        mark.append(badge);
      }
      $('guides').append(mark);
    }
    $('guide-note').textContent = mode === 'none' ? 'Preview only. Downloads use the original files.' :
      !marks.length ? (pdf ? 'Everything fits on a single page.' : 'Add a second screenshot to adjust the join.') :
      (pdf ? 'Blue lines mark PDF page breaks.' : 'Orange lines mark joins.') + ' Guides never print.';
    if (center && marks.length) {
      $('scroll').scrollTop = $('stack').clientHeight * marks[index] / height - $('scroll').clientHeight / 2;
    }
  }

  function inputRange(key, value, min, max) {
    for (const control of [$(key), $(key + '-n')]) {
      control.min = min;
      control.max = max;
      control.value = value;
    }
  }

  function showJoin() {
    $('seams').hidden = !joins.length;
    if (!joins.length) return;
    const current = joins[joinIndex];
    $('join').value = joinIndex;
    const label = {
      matched: 'Found a ' + (current.top + current.bottom) + ' px overlap. Check the orange line.',
      manual: 'Manual trim in pixels. Check the orange line.',
      unknown: 'No clear match. Both sides kept. Trim any repeated lines below.',
      duplicate: 'These shots look very similar. Check for a duplicate before trimming.',
      none: 'No trimming at this join.'
    };
    $('match').textContent = label[current.kind];
    inputRange('bottom', current.bottom, 0, current.a.h - 1 - (joins[joinIndex - 1]?.top || 0));
    inputRange('top', current.top, 0, current.b.h - 1 - (joins[joinIndex + 1]?.bottom || 0));
  }

  function showPages() {
    $('pages').hidden = !breaks.length;
    if (breaks.length) {
      if ($('break').length !== breaks.length) {
        $('break').replaceChildren(...breaks.map((_, i) => new Option('After page ' + (i + 1), i)));
      }
      $('break').value = breakIndex;
      const start = breaks[breakIndex - 1] || 0;
      inputRange('line', breaks[breakIndex], start + Math.max(1, Math.round(capacity * .3)), start + capacity);
    }
    $('page-count').textContent = breaks.length ? (breaks.length + 1) + ' pages. Editing screenshots resets page breaks.' : 'Fits on one page.';
    const [w, h] = pngSize();
    $('output').textContent = 'PNG size ' + w + ' × ' + h + ' px.' +
      (h < height ? ' Scaled down to fit browser limits. Use PDF for longer screenshots.' : '') +
      (shots.some(s => s.w !== width) ? ' Different widths are scaled to the narrowest shot.' : '');
  }

  function updateJoin() {
    $('status').textContent = '';
    calculateSegments();
    calculatePages(true);
    drawStack();
    showJoin();
    showPages();
    guides('joins');
  }

  function listButton(icon, action, index, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = disabled;
    button.dataset.action = action;
    button.textContent = icon;
    const verb = action === 'up' ? 'Move up' : action === 'down' ? 'Move down' : 'Remove';
    button.title = verb + ' screenshot ' + (index + 1);
    button.setAttribute('aria-label', button.title);
    return button;
  }

  function render() {
    const empty = shots.length === 0;
    $('drop').hidden = $('example').hidden = !empty;
    $('loaded').hidden = $('preview').hidden = empty;
    $('title').textContent = empty ? 'Example join' : 'Preview';
    $('status').textContent = '';
    $('count').textContent = shots.length + (shots.length === 1 ? ' screenshot' : ' screenshots');
    $('list').replaceChildren();
    if (empty) {
      $('dims').textContent = 'Two screenshots';
      $('error').textContent = '';
      $('stack').replaceChildren();
      joins = [];
      segments = [];
      return;
    }
    shots.forEach((shot, i) => {
      const row = document.createElement('li');
      row.className = 'st-file';
      const image = new Image();
      image.src = shot.thumb;
      image.alt = '';
      const label = document.createElement('div');
      const title = document.createElement('span');
      title.textContent = (i + 1) + '. ' + shot.file.name;
      title.title = shot.file.name;
      const dimensions = document.createElement('small');
      dimensions.textContent = shot.w + ' × ' + shot.h;
      label.append(title, dimensions);
      row.append(image, label, listButton('↑', 'up', i, i === 0),
        listButton('↓', 'down', i, i === shots.length - 1), listButton('×', 'remove', i));
      $('list').append(row);
    });
    rebuildJoins();
    $('join').replaceChildren(...joins.map((j, i) => new Option('Shots ' + (i + 1) + ' + ' + (i + 2), i)));
    updateJoin();
    if (!joins.length) $('scroll').scrollTop = 0;
  }

  function setBusy(value) {
    busy = value;
    $('work').disabled = value;
    root.setAttribute('aria-busy', value);
  }

  async function isScreenshot(file) {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const signature = String.fromCharCode(...bytes);
    return signature.startsWith('\x89PNG\r\n\x1a\n') ||
      signature.startsWith('\xff\xd8\xff') ||
      (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP');
  }

  async function add(files) {
    if (!files.length || busy) return;
    setBusy(true);
    $('error').textContent = '';
    const failures = [];
    const previousCount = shots.length;
    let pixelCount = shots.reduce((sum, s) => sum + s.w * s.h, 0);
    try {
      for (const [i, file] of files.entries()) {
        $('status').textContent = 'Checking ' + (i + 1) + ' of ' + files.length + '…';
        try {
          if (!await isScreenshot(file)) {
            failures.push(file.name + ' needs PNG, JPG or WebP.');
            continue;
          }
          if (file.size > 40 * 1024 * 1024) {
            failures.push(file.name + ' exceeds 40 MB.');
            continue;
          }
          const shot = await useSource(file, image => measure(file, image));
          if (!shot) {
            failures.push(file.name + ' needs sides between 8 and 16,384 pixels and up to 32 megapixels. Crop or split it first.');
            continue;
          }
          if (pixelCount + shot.w * shot.h > 160000000 ||
              shots.reduce((sum, s) => sum + s.h / s.w, 0) + shot.h / shot.w > 120) {
            failures.push(file.name + ' would exceed browser memory limits. Try a smaller batch.');
            continue;
          }
          shots.push(shot);
          pixelCount += shot.w * shot.h;
        } catch {
          failures.push(file.name + ' could not be read.');
        }
      }
      if (previousCount !== shots.length) {
        joinIndex = Math.max(0, previousCount - 1);
        render();
      }
      $('error').textContent = failures.length ? 'Skipped ' + failures.length + '. ' +
        failures.slice(0, 3).join(' ') + (failures.length > 3 ? ' Check the list before saving.' : '') : '';
    } finally {
      $('status').textContent = '';
      setBusy(false);
    }
  }

  // Render only the portion needed for a page. A long PDF never needs a giant canvas.
  async function raster(from, to, w, h) {
    const page = canvas(w, h);
    const ctx = white(page);
    ctx.imageSmoothingQuality = 'high';
    const y = row => Math.round((row - from) * h / (to - from));
    for (const s of segments) {
      const a = Math.max(from, s.start), b = Math.min(to, s.end);
      if (a >= b || y(a) === y(b)) continue;
      const sourceY = s.trim + (a - s.start) * s.rows / s.size;
      const sourceRows = (b - a) * s.rows / s.size;
      await useSource(s.shot.file, image => {
        ctx.drawImage(image, 0, sourceY, s.shot.w, sourceRows, 0, y(a), w, y(b) - y(a));
      });
    }
    return page;
  }

  async function encode(surface, format) {
    try {
      const blob = await new Promise(resolve => surface.toBlob(resolve, format, .95));
      if (!blob || blob.type !== format) throw new Error('Unsupported output');
      return blob;
    } finally {
      surface.width = surface.height = 1;
    }
  }

  async function pdfBlob() {
    const format = $('size').value;
    const doc = new window.jspdf.jsPDF({unit:'pt', format, compress:true});
    const pageWidth = doc.internal.pageSize.getWidth() - 2 * margin;
    const outputWidth = Math.min(width, 1800);
    const ends = [...breaks, height];
    for (const [i, end] of ends.entries()) {
      $('status').textContent = 'Creating PDF page ' + (i + 1) + ' of ' + ends.length + '…';
      const start = ends[i - 1] || 0;
      const ratio = (end - start) / width;
      const surface = await raster(start, end, outputWidth, Math.max(1, Math.round(outputWidth * ratio)));
      const jpg = await encode(surface, 'image/jpeg');
      if (i) doc.addPage();
      doc.addImage(new Uint8Array(await jpg.arrayBuffer()), 'JPEG', margin, margin, pageWidth, pageWidth * ratio, 'page-' + i);
    }
    return doc.output('blob');
  }

  async function save(format) {
    if (busy || !shots.length) return;
    setBusy(true);
    $('status').textContent = 'Preparing ' + format.toUpperCase() + '…';
    try {
      const file = format === 'pdf' ? await pdfBlob() : await encode(await raster(0, height, ...pngSize()), 'image/png');
      const link = document.createElement('a');
      link.download = 'stitched-screenshots.' + format;
      link.href = URL.createObjectURL(file);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      $('status').textContent = format.toUpperCase() + ' ready. Check your downloads.';
    } catch {
      $('status').textContent = format === 'pdf' && !window.jspdf?.jsPDF ?
        'PDF support could not load. You can still save the PNG.' :
        'Could not create this file. Try a smaller batch or choose the other format.';
    } finally {
      setBusy(false);
    }
  }

  function controls(key, apply) {
    const range = $(key), number = $(key + '-n');
    range.oninput = () => apply(+range.value);
    number.onchange = () => {
      const value = Number.isFinite(number.valueAsNumber) ? Math.round(number.valueAsNumber) : +range.value;
      apply(clamp(value, +range.min, +range.max));
    };
    number.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        number.blur();
      }
    };
  }

  $('pick').onclick = $('add').onclick = () => $('files').click();
  $('files').onchange = () => {
    const files = [...$('files').files];
    $('files').value = '';
    add(files);
  };
  document.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    root.classList.add('st-drag');
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) root.classList.remove('st-drag');
  });
  document.addEventListener('drop', event => {
    root.classList.remove('st-drag');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add([...event.dataTransfer.files]);
  });
  document.addEventListener('paste', event => {
    if (!event.clipboardData?.files.length) return;
    event.preventDefault();
    add([...event.clipboardData.files]);
  });
  $('clear').onclick = () => {
    shots.length = 0;
    render();
    $('pick').focus();
  };
  $('list').onclick = event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const index = [...$('list').children].indexOf(button.parentNode);
    const action = button.dataset.action;
    const target = action === 'remove' ? index : index + (action === 'up' ? -1 : 1);
    if (action === 'remove') shots.splice(index, 1);
    else [shots[index], shots[target]] = [shots[target], shots[index]];
    joinIndex = Math.max(0, Math.min(index, target) - (action === 'remove' ? 1 : 0));
    render();
    const row = $('list').children[Math.min(target, shots.length - 1)];
    if (row) (row.querySelector('button[data-action="' + action + '"]:enabled') || row.querySelector('button:enabled')).focus();
    else $('pick').focus();
  };
  $('join').onchange = () => {
    joinIndex = +$('join').value;
    showJoin();
    guides('joins');
  };
  for (const key of ['bottom','top']) {
    controls(key, value => {
      joins[joinIndex][key] = value;
      joins[joinIndex].kind = 'manual';
      updateJoin();
    });
  }
  $('auto').onclick = () => {
    const join = findJoin(shots[joinIndex], shots[joinIndex + 1]);
    if (join.bottom > +$('bottom').max || join.top > +$('top').max) {
      $('match').textContent = 'This cut would remove a whole shot. Adjust the neighboring join first.';
      return;
    }
    joins[joinIndex] = join;
    updateJoin();
  };
  $('undo').onclick = () => {
    Object.assign(joins[joinIndex], {bottom: 0, top: 0, kind: 'none'});
    updateJoin();
  };
  $('break').onchange = () => {
    breakIndex = +$('break').value;
    showPages();
    guides('pages');
  };
  controls('line', value => {
    manualBreaks = breaks.slice(0, breakIndex);
    manualBreaks.push(value);
    calculatePages(false);
    showPages();
    guides('pages');
    $('status').textContent = '';
  });
  $('size').onchange = $('reset').onclick = () => {
    calculatePages(true);
    showPages();
    guides('pages');
    $('status').textContent = '';
  };
  $('show-joins').onclick = () => guides('joins');
  $('show-breaks').onclick = () => guides('pages');
  $('hide').onclick = () => guides('none', false);
  $('png').onclick = () => save('png');
  $('pdf').onclick = () => save('pdf');
})();
