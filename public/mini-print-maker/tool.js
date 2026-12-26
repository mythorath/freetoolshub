'use strict';

const $ = id => document.getElementById(id);
const choices = Array.from(document.querySelectorAll('[data-count]'));
const items = [];
let perSheet = 4;
let page = 0;
let sequence = 0;
let active = null;
let skipped = [];
let busy = false;
const batch = 25;
const pages = () => Math.ceil(items.length / perSheet);
const countText = (n, singular, plural = singular + 's') => n + ' ' + (n === 1 ? singular : plural);
const nameFor = index => 'sheet-' + String(index + 1).padStart(Math.max(3, String(pages()).length), '0') + '.jpg';
const layout = () => {
  const columns = perSheet === 2 ? 1 : 2;
  return {columns, rows: perSheet / columns, width: 1200 / columns, height: 1800 * columns / perSheet};
};

function setBusy(value) {
  busy = value;
  $('options').disabled = value;
  $('board').inert = value;
  for (const id of ['save', 'zip', 'part']) $(id).disabled = value || !items.length;
}

function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el;
}

// Keep only a small preview in memory. Reopen each source for its final print.
async function withPhoto(file, fn) {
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

function readItem(file) {
  return withPhoto(file, image => {
    const w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h) throw new Error('Empty image');
    const scale = Math.min(1, 230 / Math.max(w, h));
    const thumb = canvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    thumb.getContext('2d').drawImage(image, 0, 0, thumb.width, thumb.height);
    // A matching tiny preview is a hint only. Never discard a possible repeat.
    const sample = canvas(12, 12);
    sample.getContext('2d').drawImage(thumb, 0, 0, 12, 12);
    const key = [w, h, sample.toDataURL()].join('/');
    return {file, thumb, w, h, key, seq: sequence++, position: .5, fit: null, checked: false};
  });
}

function showSkipped() {
  $('notice').replaceChildren();
  if (!skipped.length) return;
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = countText(skipped.length, 'file') + ' skipped. Please use readable JPG, PNG or WebP images.';
  details.append(summary);
  skipped.forEach(name => {
    const line = document.createElement('div');
    line.textContent = name;
    details.append(line);
  });
  $('notice').append(details);
}

async function addFiles(files) {
  if (busy || !files.length || $('editor').open) return;
  setBusy(true);
  if (!items.length) skipped = [];
  const prev = items.length;
  try {
    for (const [i, file] of files.entries()) {
      $('progress').textContent = 'Checking photo ' + (i + 1) + ' of ' + files.length + '…';
      try {
        if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error('Unsupported');
        items.push(await readItem(file));
      } catch {
        skipped.push(file.name);
      }
    }
    showSkipped();
    sortAlbum();
    page = $('order').value === 'initial' ? Math.floor(prev / perSheet) : 0;
    $('progress').textContent = '';
    render();
  } finally {
    setBusy(false);
  }
}

function sortAlbum() {
  const by = $('order').value;
  const collator = new Intl.Collator(undefined, {numeric: true});
  items.sort((a, b) => {
    if (by === 'filename') return collator.compare(a.file.name, b.file.name) || a.seq - b.seq;
    if (by === 'date') return a.file.lastModified - b.file.lastModified || a.seq - b.seq;
    return a.seq - b.seq;
  });
}

function geometry(item) {
  const {width, height} = layout();
  const turn = $('turn').checked && (width - height) * (item.w - item.h) < 0;
  const w = turn ? item.h : item.w;
  const h = turn ? item.w : item.h;
  const inset = $('borders').checked ? 12 : 0;
  const iw = width - 2 * inset, ih = height - 2 * inset;
  const fit = item.fit ?? $('fit').value === 'fit';
  const scale = (fit ? Math.min : Math.max)(iw / w, ih / h);
  const dw = w * scale, dh = h * scale;
  const lost = fit ? 0 : Math.max(0, 1 - (iw * ih) / (dw * dh));
  const pos = fit ? .5 : item.position;
  return {width, height, turn, inset, iw, ih, dw, dh, fit, lost, ppi: 300 / scale,
    dx: inset + (iw - dw) * pos, dy: inset + (ih - dh) * pos};
}

function warnings(item) {
  const g = geometry(item);
  const reasons = [];
  if (item.repeat) reasons.push('Possible repeat of photo ' + item.repeat);
  if (g.lost > .20) reasons.push('Crop removes ' + Math.round(g.lost * 100) + '%');
  if (g.ppi < 200) reasons.push('May look soft at ' + Math.round(g.ppi) + ' pixels/in');
  return reasons;
}

function draw(ctx, item, source, x = 0, y = 0, ratio = 1) {
  const g = geometry(item);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(ratio, ratio);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, g.width, g.height);
  ctx.beginPath();
  ctx.rect(g.inset, g.inset, g.iw, g.ih);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(g.dx, g.dy);
  if (g.turn) {
    ctx.translate(g.dw, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(source, 0, 0, g.dh, g.dw);
  } else {
    ctx.drawImage(source, 0, 0, g.dw, g.dh);
  }
  ctx.restore();
}

function render() {
  const n = items.length;
  const {columns, rows, width, height} = layout();
  const empty = n === 0;
  $('demo').hidden = $('drop').hidden = $('sampleInfo').hidden = !empty;
  $('sheet').hidden = $('loaded').hidden = $('pages').hidden = empty;
  $('previewLabel').textContent = empty ? 'Sample sheet' : 'Tap a photo to adjust';
  for (const el of [$('demo'), $('sheet')]) {
    el.style.setProperty('--cols', columns);
    el.style.setProperty('--rows', rows);
  }
  choices.forEach(b => b.setAttribute('aria-pressed', +b.dataset.count === perSheet));
  $('sheet').replaceChildren();
  if (empty) {
    [...$('demo').children].forEach((el, i) => el.hidden = i >= perSheet);
    $('demo').setAttribute('aria-label', 'Example sheet of ' + perSheet + ' photos');
    $('sampleInfo').textContent = perSheet + ' mini prints  ·  ' + Math.min(width,height) / 300 + ' × ' + Math.max(width,height) / 300 + ' in each';
    setBusy(false);
    return;
  }
  page = Math.max(0, Math.min(pages() - 1, page));
  $('totals').textContent = countText(n, 'photo') + ' → ' + countText(pages(), 'sheet');
  $('page').value = page + 1;
  $('page').max = $('total').textContent = pages();
  $('prev').disabled = !page;
  $('nextPage').disabled = page === pages() - 1;
  const first = new Map();
  items.forEach((item, i) => {
    const repeat = first.get(item.key);
    if (!repeat) first.set(item.key, i + 1);
    if (item.repeat !== repeat) item.checked = false;
    item.repeat = repeat;
    item.flag = !item.checked && warnings(item).length > 0;
  });
  const issues = items.filter(item => item.flag).length;
  $('flags').textContent = issues ? countText(issues, 'photo') + ' to check' : 'No remaining flags. Check the edges before printing.';
  $('review').hidden = !issues;
  for (let i = page * perSheet; i < Math.min(n, (page + 1) * perSheet); i++) {
    const item = items[i];
    const cell = document.createElement('button');
    const thumbnail = canvas(width / 3, height / 3);
    draw(thumbnail.getContext('2d'), item, item.thumb, 0, 0, 1/3);
    cell.append(thumbnail);
    cell.classList.toggle('flag', item.flag);
    cell.title = 'Photo ' + (i + 1) + ' · ' + item.file.name + (item.flag ? ' · ' + warnings(item).join(', ') : '');
    cell.setAttribute('aria-label', 'Edit ' + cell.title);
    cell.onclick = () => edit(item);
    $('sheet').append(cell);
  }
  $('parts').hidden = pages() <= batch;
  const selected = $('range').value;
  $('range').replaceChildren();
  for (let i = 0; i < pages(); i += batch) {
    $('range').add(new Option('Sheets ' + (i + 1) + ' – ' + Math.min(i + batch, pages()), i));
  }
  if (+selected < pages() && selected !== '') $('range').value = selected;
}

function edit(item) {
  active = item;
  page = Math.floor(items.indexOf(item) / perSheet);
  render();
  $('editTitle').textContent = 'Photo ' + (items.indexOf(item) + 1) + ' of ' + items.length;
  $('filename').textContent = item.file.name;
  $('keep').checked = geometry(item).fit;
  $('shift').value = item.position * 100;
  $('done').textContent = item.flag ? 'Mark checked' : 'Done';
  updateCrop();
  $('editor').showModal();
}

function updateCrop() {
  const draft = {...active, position: +$('shift').value / 100, fit: $('keep').checked};
  const g = geometry(draft);
  $('crop').width = g.width;
  $('crop').height = g.height;
  draw($('crop').getContext('2d'), draft, draft.thumb);
  $('shiftLabel').hidden = g.lost < .001;
  $('reason').textContent = warnings(draft).join(' · ') || 'Check the edges before printing.';
}

function download(blob, name) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}

// Set the JFIF density so editors opening the 1200 x 1800 pixels also see 4 x 6 inches.
function setPrintDensity(bytes) {
  if (bytes[2] === 255 && bytes[3] === 224 && bytes[6] === 74 && bytes[7] === 70 &&
      bytes[8] === 73 && bytes[9] === 70 && bytes[10] === 0) {
    bytes.set([1, 1, 44, 1, 44], 13);
    return bytes;
  }
  const out = new Uint8Array(bytes.length + 18);
  out.set([255,216,255,224,0,16,74,70,73,70,0,1,1,1,1,44,1,44,0,0]);
  out.set(bytes.subarray(2), 20);
  return out;
}

async function exportSheet(index, surface) {
  const ctx = surface.getContext('2d');
  const {columns, width, height} = layout();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1200, 1800);
  const start = index * perSheet;
  for (let i = 0; i < perSheet && start + i < items.length; i++) {
    const item = items[start + i];
    await withPhoto(item.file, img => draw(ctx, item, img, i % columns * width, Math.floor(i / columns) * height));
  }
  const blob = await new Promise(resolve => surface.toBlob(resolve, 'image/jpeg', .96));
  if (!blob || blob.type !== 'image/jpeg') throw new Error('JPEG encoding unavailable');
  return setPrintDensity(new Uint8Array(await blob.arrayBuffer()));
}

async function saveRange(start, end, zip) {
  if (busy || !items.length) return;
  setBusy(true);
  const surface = canvas(1200, 1800);
  let index = start;
  try {
    // Store completed chunks as immutable blobs. No second full-album Uint8Array.
    const parts = [];
    let size = 0;
    let finished = false;
    const archive = zip && new fflate.Zip((error, bytes, last) => {
      if (error) throw error;
      parts.push(new Blob([bytes]));
      size += bytes.byteLength;
      finished = last;
    });
    for (; index < end; index++) {
      $('progress').textContent = 'Preparing sheet ' + (index + 1) + ' of ' + end + '…';
      const jpg = await exportSheet(index, surface);
      if (!zip) {
        download(new Blob([jpg], {type:'image/jpeg'}), nameFor(index));
        break;
      }
      const file = new fflate.ZipPassThrough(nameFor(index));
      archive.add(file);
      file.push(jpg, true);
      if (size > 128 * 1024 * 1024 && end - start > batch) {
        archive.terminate();
        $('progress').textContent = 'This ZIP exceeds 128 MB. Save the 25-sheet ranges above to use less memory. Your edits are still here.';
        return;
      }
    }
    if (zip) {
      archive.end();
      if (!finished) throw new Error('Incomplete ZIP');
      const label = start || end !== pages() ? '-' + (start + 1) + '-' + end : '';
      download(new Blob(parts, {type:'application/zip'}), 'mini-prints' + label + '.zip');
    }
    const used = Math.min(items.length, end * perSheet) - start * perSheet;
    $('progress').textContent = 'Prepared ' + countText(used, 'photo') + ' on ' + countText(end - start, 'sheet') +
      '. ' + (zip ? 'Unzip before ordering.' : 'Print at 4 × 6 inches.');
  } catch (e) {
    $('progress').textContent = 'Could not save ' + (index < end ? 'sheet ' + (index + 1) : 'this archive') +
      '. Try a smaller batch or reselect your photos.';
  } finally {
    surface.width = surface.height = 1;
    setBusy(false);
  }
}

function resetChecks() {
  for (const item of items) item.checked = false;
  $('progress').textContent = '';
  render();
}

choices.forEach(btn => btn.onclick = () => {
  if (perSheet === +btn.dataset.count) return;
  page = Math.floor(page * perSheet / +btn.dataset.count);
  perSheet = +btn.dataset.count;
  resetChecks();
});
$('guide').onclick = () => $('tips').scrollIntoView({block: 'start'});
$('pick').onclick = $('add').onclick = () => $('files').click();
$('files').onchange = () => {
  const files = [...$('files').files];
  $('files').value = '';
  addFiles(files);
};
document.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  $('drop').classList.add('hover');
});
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget) $('drop').classList.remove('hover');
});
document.addEventListener('drop', e => {
  e.preventDefault();
  $('drop').classList.remove('hover');
  addFiles([...e.dataTransfer.files]);
});
$('clear').onclick = () => {
  items.length = 0;
  skipped = [];
  page = sequence = 0;
  $('progress').textContent = '';
  $('order').value = 'initial';
  showSkipped();
  render();
};
$('fit').onchange = resetChecks;
$('borders').onchange = $('turn').onchange = resetChecks;
$('order').onchange = () => {sortAlbum(); page = 0; render();};
$('prev').onclick = () => {page--; render();};
$('nextPage').onclick = () => {page++; render();};
$('page').onchange = () => {page = Math.round(+$('page').value) - 1; render();};
$('review').onclick = () => edit(items.find(item => item.flag));
$('shift').oninput = $('keep').onchange = updateCrop;
$('exit').onclick = () => $('editor').close();
$('editor').onclose = () => {active = null;};
$('done').onclick = () => {
  active.position = +$('shift').value / 100;
  if ($('keep').checked !== geometry(active).fit) {
    active.fit = $('keep').checked === ($('fit').value === 'fit') ? null : $('keep').checked;
  }
  active.checked = true;
  $('editor').close();
  render();
};
$('remove').onclick = () => {
  items.splice(items.indexOf(active), 1);
  $('editor').close();
  $('progress').textContent = '';
  render();
};
$('zip').onclick = () => saveRange(0, pages(), true);
$('part').onclick = () => saveRange(+$('range').value, Math.min(pages(), +$('range').value + batch), true);
$('save').onclick = () => saveRange(page, page + 1, false);
render();
