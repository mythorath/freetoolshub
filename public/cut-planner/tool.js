(() => {
  'use strict';
  const el = id => document.getElementById('lc-' + id);
  const root = el('parts').closest('.lumber');
  const html = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const maxRows = 60;
  const maxPieces = 250;
  const maxLength = 1_000_000_000_000;
  const scale = {in:25_400_000, mm:1_000_000};
  const names = {parts:'Piece', stock:'Store board', own:'Owned board'};
  const fields = {parts:['Length', 'Quantity', 'Name'], stock:['Length','Price','Available'], own:['Length','Quantity']};
  const defaults = {parts:['','1',''], stock:['','',''], own:['','1']};
  const money = cents => (cents / 100).toLocaleString('en-US',{style:'currency', currency:'USD'});
  const numberOf = (qty, word) => qty + ' ' + word + (qty === 1 ? '' : 's');
  const snapshot = () => JSON.stringify(job);
  const history = [];
  let job = example(), plan, data;
  function example() {
    return {version:1, unit:'in', kerf:'1/8', parts:[['48','2','Side'],['29 1/2','4','Shelf'],['16','2','Brace']],
      stock:[['96','8.95',''], ['120','11.50','3']], own:[['32','1']], done:[], pin:null};
  }
  function empty() {
    return {version:1, unit:job.unit, kerf:job.unit === 'in' ? '1/8' : '3', parts:[defaults.parts.slice()],
      stock:[defaults.stock.slice()], own:[], done:[], pin:null};
  }

  // Lengths are integer millionths of a millimeter. Standard 1/64" fractions
  // are exact, even when the last cut uses the board's existing end.
  function parseLength(value, unit, allowZero = false) {
    let s = value.trim().toLowerCase();
    let extra = 0;
    if (unit === 'in') {
      const frac = {'¼':'1/4','½':'1/2','¾':'3/4','⅛':'1/8','⅜':'3/8','⅝':'5/8','⅞':'7/8'};
      s = s.replace(/[¼½¾⅛⅜⅝⅞]/g, c => ' ' + frac[c]).replace(/(?:in|["”″])$/, '').trim();
      const feet = s.match(/^(\d+)['’′]\s*(.*)$/);
      if (feet) {
        extra = Number(feet[1]) * 12;
        s = feet[2] || '0';
      }
    } else s = s.replace(/mm$/, '').trim();
    let n;
    const fraction = unit === 'in' && s.match(/^(?:(\d+)(?:\s+|-))?(\d+)\s*\/\s*(\d+)$/);
    if (fraction) {
      const top = +fraction[2], bottom = +fraction[3];
      if (![2,4,8,16,32,64].includes(bottom) || (fraction[1] && top >= bottom)) return null;
      n = Number(fraction[1] || 0) + top / bottom;
    } else if (/^(?:\d+\.?\d*|\.\d+)$/.test(s)) n = Number(s);
    else return null;
    const length = Math.round((n + extra) * scale[unit]);
    return Number.isSafeInteger(length) && length <= maxLength && (allowZero || length > 0) ? length : null;
  }
  function formatted(n, unit = job.unit) {
    if (unit === 'in') {
      const whole = Math.floor(n / scale.in);
      const rest = n % scale.in;
      if (!rest) return String(whole);
      for (const d of [2,4,8,16,32,64]) {
        if (rest * d % scale.in === 0) return (whole ? whole + ' ' : '') + (rest * d / scale.in) + '/' + d;
      }
    }
    return String(Number((n / scale[unit]).toFixed(8)));
  }
  const measure = n => formatted(n) + (job.unit === 'in' ? '″' : ' mm');
  function read(raw) {
    const reject = (id, msg) => { throw Object.assign(new Error(msg), {field:id}); };
    const kerf = parseLength(raw.kerf,raw.unit,true);
    if (kerf === null) reject('kerf','Enter a blade width of zero or more.');
    const pieces = [], boards = [];
    for (const group of Object.keys(fields)) {
      raw[group].forEach((row, i) => {
        if (group === 'stock' && row.every(v => !v.trim()) && raw.own.length) return;
        const id = group + '-' + i + '-';
        const title = names[group] + ' ' + (i + 1);
        const len = parseLength(row[0],raw.unit);
        if (len === null) reject(id + 0, title + ' needs a positive length. ' +
          (raw.unit === 'in' ? 'Try 18 1/2 or 18.5.' : 'Try 470.5 mm.'));
        const store = group === 'stock', qi = store ? 2 : 1;
        const qtyText = row[qi].trim();
        const qty = store && !qtyText ? Infinity : Number(qtyText);
        if (!(store && !qtyText) && (!/^\d+$/.test(qtyText) || qty > 9999)) {
          reject(id + qi, title + ' needs a whole quantity from 0 to 9999.');
        }
        if (group === 'parts') {
          if (pieces.length + qty > maxPieces) reject(id + qi, 'Plan up to ' + maxPieces + ' pieces at a time. Try dividing the job into smaller groups.');
          for (let j=0; j<qty; j++) pieces.push({len, i, name:row[2].trim()});
        } else {
          const amount = store ? row[1].trim().replace(/^\$/,'') : '0';
          if (qty > 0 && (!/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(amount) || Number(amount) > 999999)) {
            reject(id + 1, title + ' needs a price per board in dollars, for example 7.95.');
          }
          if (qty) boards.push({len, qty, cents:Math.round(Number(amount) * 100), i, group});
        }
      });
    }
    if (!pieces.length && !raw.done.length) reject('parts','Add at least one piece with a quantity above zero.');
    if (!boards.length && pieces.length) reject('stock','Add a board you can buy or an offcut you already have.');
    pieces.sort((a,b) => b.len - a.len || a.i - b.i);
    boards.sort((a,b) => a.cents-b.cents || a.len-b.len);
    return {pieces,boards,kerf};
  }

  // Each piece consumes its length plus one cut unless it ends exactly flush.
  function wasteAfter(available, piece, k) {
    return available === piece ? 0 : available - piece - k;
  }
  function solve({pieces,boards,kerf}) {
    let best = null;
    function record(rows) {
      const total = rows.reduce((s, r) => s + r.board.cents,0);
      const used = rows.reduce((s,r) => s + r.board.len,0);
      if (best && (total > best.total || (total === best.total &&
        (used > best.used || (used === best.used && rows.length >= best.rows.length))))) return;
      best = {total, used, rows:rows.map(r => ({...r, cuts:r.cuts.slice()}))};
    }
    // Try best coverage per dollar, cheapest board, shortest board and largest load.
    for (let mode=0; mode<4; mode++) {
      const left = pieces.slice(), limits = boards.map(b => b.qty), rows = [];
      while (left.length) {
        let pick = null;
        for (let i=0; i<boards.length; i++) {
          const b = boards[i];
          if (!limits[i] || wasteAfter(b.len,left[0].len,kerf) < 0) continue;
          let rest = b.len, filled = 0;
          for (const p of left) {
            const next = wasteAfter(rest,p.len,kerf);
            if (next < 0) continue;
            rest = next;
            filled += p.len;
            if (!rest) break;
          }
          const score = [b.cents / filled,b.cents,b.len,-filled][mode];
          if (!pick || score < pick.score || (score === pick.score && rest < pick.rest)) pick = {i,score,rest};
        }
        if (!pick) break;
        const board = boards[pick.i], cuts = [];
        limits[pick.i]--;
        let rest = board.len;
        for (let j=0;j<left.length && rest;) {
          const next = wasteAfter(rest,left[j].len,kerf);
          if (next < 0) {j++; continue;}
          rest = next;
          cuts.push(left.splice(j,1)[0]);
        }
        rows.push({board, cuts, rest});
      }
      if (!left.length) record(rows);
    }
    // Bounded search catches non-obvious groupings with finite inventory.
    if (pieces.length <= 18 && boards.length <= 12) {
      const limits = boards.map(b => b.qty), rows = [];
      let budget = 18000;
      function visit(n, paid) {
        if (--budget < 0 || (best && paid > best.total)) return;
        if (n === pieces.length) return record(rows);
        const piece = pieces[n];
        const tried = new Set();
        for (const row of rows) {
          const old = row.rest;
          if (tried.has(old)) continue;
          tried.add(old);
          const next = wasteAfter(old,piece.len,kerf);
          if (next < 0) continue;
          row.rest = next;
          row.cuts.push(piece);
          visit(n + 1, paid);
          row.cuts.pop();
          row.rest = old;
          if (budget < 0) return;
        }
        for (let i=0;i<boards.length;i++) {
          const board = boards[i];
          if (best && paid + board.cents > best.total) break;
          if (!limits[i]) continue;
          const rest = wasteAfter(board.len,piece.len,kerf);
          if (rest < 0) continue;
          limits[i]--;
          rows.push({board, rest, cuts:[piece]});
          visit(n + 1, paid + board.cents);
          rows.pop();
          limits[i]++;
          if (budget < 0) return;
        }
      }
      visit(0,0);
    }
    return best;
  }

  function controls() {
    el('unit').value = job.unit;
    el('kerf').value = job.kerf;
    el('hint').textContent = job.unit === 'in' ? 'Use inches like 18 1/2 or 18.5. A length of 96 is 8 feet.' : 'Use millimeters throughout. A length of 2400 is 2.4 meters.';
    for (const group of Object.keys(fields)) {
      const cols = group === 'own' ? ' lc-own' : group === 'stock' ? ' lc-cost' : '';
      const labels = group !== 'own' || !job.own.length ? '' :
        '<div class="lc-fields lc-own lc-labels" aria-hidden="true"><span>Length</span><span>Available</span></div>';
      el(group).innerHTML = labels + job[group].map((row, i) => {
        const title = names[group] + ' ' + (i + 1);
        const inputs = row.map((v,j) => {
          const field = fields[group][j], id = group + '-' + i + '-' + j;
          const mode = field === 'Length' ? (job.unit === 'in' ? 'text' : 'decimal') :
            field === 'Price' ? 'decimal' : field === 'Name' ? 'text' : 'numeric';
          const ph = field === 'Available' ? '∞' : field === 'Name' ? 'Optional' : field === 'Length' ? job.unit : field === 'Price' ? '0.00' : '0';
          return `<input id="lc-${id}" data-cell="${id}" aria-label="${title} ${field.toLowerCase()}" placeholder="${ph}" maxlength="28" inputmode="${mode}" autocomplete="off" value="${html(v)}">`;
        }).join('');
        return `<div class="lc-fields${cols}">${inputs}<button type="button" aria-label="Remove ${title}" data-del="${group}-${i}">×</button></div>`;
      }).join('');
    }
  }

  function describe(cuts) {
    const groups = [];
    for (const cut of cuts) {
      const prev = groups.at(-1);
      if (prev && prev.len === cut.len && prev.name === cut.name) prev.qty++;
      else groups.push({...cut,qty:1});
    }
    return groups.map(g => (g.qty > 1 ? g.qty + ' × ' : '') + measure(g.len) +
      (g.name ? ' ' + html(g.name) : '')).join(' &nbsp;·&nbsp; ');
  }
  const spent = () => job.done.reduce((s,b) => s + b.cents,0);
  function boardCard({board,rest,cuts},i) {
    const width = v => (100 * v / board.len).toFixed(5);
    const used = cuts.reduce((s,p) => s + p.len,0);
    const lost = board.len - used - rest;
    const count = rest > 0 || (data.kerf && lost === data.kerf * cuts.length) ? cuts.length : cuts.length - 1;
    const bars = cuts.map((cut,index) =>
      `<span style="width:${width(cut.len)}%">${cut.len / board.len > .24 ? measure(cut.len) : ''}</span>` +
      (index < count ? `<i style="width:${width(data.kerf)}%"></i>` : '')
    ).join('');
    const keep = !rest ? '' :
      `<label>Offcut to keep (${job.unit})<input type="text" id="lc-remnant-${i}" placeholder="Blank to discard" maxlength="28" autocomplete="off"></label>`;
    return `<article class="lc-board">
      <div class="lc-heading"><h3>Board ${i+1} · ${measure(board.len)}</h3>
        <small>${board.group === 'own' ? 'On hand' : 'Buy · ' + money(board.cents)}</small></div>
      <div class="lc-rail" aria-hidden="true">${bars}</div>
      <p class="lc-cuts">${describe(cuts)}</p>
      <p class="lc-muted">${numberOf(count,'cut')} · ${measure(lost)} kerf · ${measure(rest)} left</p>
      <details><summary>Finish this board</summary>
        <p class="lc-note">Record these pieces as complete.${rest ? ' Enter the measured leftover to reuse it.' : ''}</p>
        <div class="lc-finish">${keep}<button type="button" data-finish="${i}">Mark complete</button></div>
      </details>
    </article>`;
  }
  function showPlan() {
    const {rows,total,used} = plan;
    const cost = spent() + total;
    const counts = new Map();
    let owned = 0;
    for (const row of rows) {
      if (row.board.group === 'own') owned++;
      counts.set(row.board, (counts.get(row.board) || 0) + 1);
    }
    const shopping = [...counts].map(([board,qty]) => {
      const label = board.group === 'stock' ? 'Buy ' : 'Use ';
      const amount = board.group === 'stock' ? money(board.cents * qty) : 'On hand';
      return `<li class="lc-line"><strong>${label}${qty} × ${measure(board.len)}</strong><span>${amount}</span></li>`;
    }).join('');
    const rest = rows.reduce((s,r) => s + r.rest,0);
    const lost = used - rest - data.pieces.reduce((s,p) => s + p.len,0);
    const diff = job.pin === null ? '' : job.pin === cost ? 'Same as pinned price' :
      money(Math.abs(cost-job.pin)) + (cost > job.pin ? ' more' : ' less') + ' than pinned ' + money(job.pin);
    const title = rows.length ? 'Shopping list' : 'All pieces completed';
    el('status').textContent = money(cost) + ' project total. ' + numberOf(rows.length - owned,'board') + ' to buy. ' + diff;
    el('jump').textContent = money(cost) + ' · View plan ↓';
    el('plan').innerHTML = `<div class="lc-bill">
        <div class="lc-line"><div><h2>Estimated project cost</h2><b id="lc-total">${money(cost)}</b></div>
          <button type="button" id="lc-pin">${job.pin === null ? 'Pin price' : 'Unpin price'}</button></div>
        ${job.done.length ? `<p>${money(spent())} completed + ${money(total)} still to buy</p>` : ''}
        ${diff ? `<p id="lc-diff" class="lc-delta">${diff}</p>` : ''}
        <div class="lc-stats">
          <span><strong>${rows.length - owned}</strong>Boards to buy</span>
          <span><strong>${owned}</strong>Use on hand</span>
          <span><strong>${data.pieces.length}</strong>Pieces to go</span>
        </div>
      </div>
      <div class="lc-shopping">
        <div class="lc-heading"><h2>${title}</h2><button type="button" id="lc-print">Print / PDF</button></div>
        ${rows.length ? `<ul>${shopping}</ul>` : ''}
        <p class="lc-note">${rows.length ? 'Best arrangement found. A cheaper combination may exist.' : 'Add more pieces to keep planning with this inventory.'}</p>
      </div>
      ${rows.length ? `<div class="lc-heading"><h2>Cut sequence</h2><small>Blade width ${measure(data.kerf)}</small></div>
        <p class="lc-note">Working left to right · ${measure(lost)} total kerf · ${measure(rest)} remaining</p>` : ''}
      ${rows.map(boardCard).join('')}`;
  }
  function showDone() {
    el('finished').innerHTML = !job.done.length ? '' :
      `<h2>Completed boards · ${job.done.length}</h2>` + job.done.map((b,i) =>
        `<p><strong>${i+1}. ${measure(b.len)} · ${b.group === 'stock' ? money(b.cents) : 'On hand'}</strong> — ${describe(b.cuts)}${b.saved ? ' · Saved ' + measure(b.saved) : ''}</p>`
      ).join('');
  }
  function update() {
    el('message').hidden = true;
    el('undo').disabled = !history.length;
    const sample = snapshot() === JSON.stringify(example());
    el('mode').textContent = sample ? 'Example project · Small bookcase' : 'Your project · Local only';
    el('example').hidden = sample;
    root.querySelectorAll('[aria-invalid]').forEach(input => input.removeAttribute('aria-invalid'));
    el('error').hidden = true;
    showDone();
    plan = null;
    try {
      data = read(job);
      plan = solve(data);
      if (!plan) {
        const tooLong = data.pieces.find(p => !data.boards.some(b => wasteAfter(b.len,p.len,data.kerf)>=0));
        throw new Error(tooLong ? 'No available board fits a ' + measure(tooLong.len) + ' piece with this blade width. Add a longer board or an exact match.' :
          'Could not fit every piece into the available boards. Check quantities, add stock or divide the job into smaller batches.');
      }
      showPlan();
    } catch(e) {
      const target = e.field && el(e.field);
      if (target && target.matches('input')) target.setAttribute('aria-invalid','true');
      el('error').textContent = e.message;
      el('jump').textContent = 'Check inputs ↓';
      el('error').hidden = false;
      el('status').textContent = '';
      el('plan').replaceChildren();
    }
  }
  function warn(msg) {
    el('message').textContent = msg;
    el('message').hidden = false;
  }
  function checkpoint(value = snapshot()) {
    if (history.at(-1) !== value) history.push(value);
    if (history.length > 32) history.shift();
  }
  function redraw() {
    controls();
    update();
  }
  function complete(i) {
    if (!plan) return;
    const {board,cuts,rest} = plan.rows[i];
    const measured = el('remnant-' + i);
    const saved = measured && measured.value.trim() ? parseLength(measured.value,job.unit,true) : 0;
    if (saved === null || saved > rest || (saved && job.own.length >= maxRows)) {
      measured.setCustomValidity(saved && job.own.length >= maxRows ? 'Use or remove another offcut before adding this one.' :
        'Enter a measured leftover up to ' + measure(rest) + ', or leave blank to discard it.');
      measured.reportValidity();
      measured.oninput = () => measured.setCustomValidity('');
      return;
    }
    if (job.done.length >= maxPieces) return warn('Save this job and start a new plan after 250 finished boards.');
    checkpoint();
    const qty = board.group === 'stock' ? 2 : 1;
    const row = job[board.group][board.i];
    if (Number.isFinite(board.qty)) {
      row[qty] = String(board.qty-1);
      if (board.group === 'own' && board.qty === 1) job.own.splice(board.i,1);
    }
    for (const p of cuts) job.parts[p.i][1] = String(+job.parts[p.i][1]-1);
    job.done.push({group:board.group,len:board.len,cents:board.cents,
      cuts:cuts.map(({len,name}) => ({len,name})),saved});
    if (saved) job.own.push([formatted(saved),'1']);
    redraw();
    el('status').textContent = 'Board complete. ' + el('status').textContent;
    el('results').scrollIntoView({block:'nearest'});
  }

  // Save only project inputs and a read-only ledger. Recalculate the live plan on open.
  function validate(raw) {
    const validText = text => typeof text === 'string' && text.length <= 28 && !/[\r\n]/.test(text);
    const positive = n => Number.isSafeInteger(n) && n > 0 && n <= maxLength;
    const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e11;
    if (!raw || raw.version !== 1 || !['in','mm'].includes(raw.unit) || !validText(raw.kerf) ||
        !(raw.pin===null || cents(raw.pin)) || !Array.isArray(raw.done) || raw.done.length > maxPieces) return false;
    for (const group of Object.keys(fields)) {
      if (!Array.isArray(raw[group]) || raw[group].length > maxRows || raw[group].some(row =>
        !Array.isArray(row) || row.length !== fields[group].length || !row.every(validText))) return false;
    }
    return raw.done.every(r => r && ['stock','own'].includes(r.group) && positive(r.len) && cents(r.cents) &&
      r.cents <= 99999900 && (r.saved===0 || positive(r.saved)) && Array.isArray(r.cuts) &&
      r.cuts.length > 0 && r.cuts.length <= maxPieces &&
      r.cuts.every(c => c && positive(c.len) && validText(c.name)) &&
      r.cuts.reduce((s,c)=>s+c.len, r.saved) <= r.len);
  }
  function save() {
    const url = URL.createObjectURL(new Blob([snapshot()],{type:'application/json'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mythorath-cut-plan.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),15000);
  }
  el('import').addEventListener('change',async e=>{
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 6_000_000) throw new Error('File too large');
      const raw = JSON.parse(await file.text());
      if (!validate(raw)) throw new Error('Invalid project');
      checkpoint();
      job = raw;
      redraw();
    } catch {
      warn('Could not read that file. Choose a JSON project saved with this cut planner.');
    }
  });
  el('unit').addEventListener('change',e => {
    const next = e.target.value, old = job.unit;
    function convert(s) {
      if (!s.trim()) return '';
      const n = parseLength(s,old,true);
      if (n === null) throw new Error('Invalid length');
      return formatted(n,next);
    }
    const converted = JSON.parse(snapshot());
    try {
      converted.unit = next;
      converted.kerf = convert(job.kerf);
      for (const group of Object.keys(fields)) {
        for (const row of converted[group]) row[0] = convert(row[0]);
      }
      checkpoint();
      job = converted;
      redraw();
    } catch {
      e.target.value = old;
      warn('Fix invalid measurements before converting units.');
    }
  });

  let editing = null;
  root.addEventListener('focusout',() => { editing = null; });
  root.addEventListener('input',e => {
    const cell = e.target.dataset.cell;
    if (!cell && e.target !== el('kerf')) return;
    if (editing !== e.target) checkpoint();
    editing = e.target;
    if (cell) {
      const [group,index,j] = cell.split('-');
      job[group][index][j] = e.target.value;
    } else job.kerf = e.target.value;
    update();
  });
  root.addEventListener('click',e => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    const {add,del,finish} = button.dataset;
    if (add) {
      if (job[add].length >= maxRows) return warn('Use up to ' + maxRows + ' rows in this section. Group identical lengths using the quantity field.');
      checkpoint();
      job[add].push(defaults[add].slice());
      redraw();
      el(add + '-' + (job[add].length-1) + '-0').focus();
    } else if (del) {
      const [group,index] = del.split('-');
      checkpoint();
      job[group].splice(+index,1);
      redraw();
    } else if (finish !== undefined) complete(+finish);
    else switch (button.id) {
      case 'lc-undo':
        if (history.length) { job = JSON.parse(history.pop()); redraw(); }
        break;
      case 'lc-pin':
        checkpoint();
        job.pin = job.pin === null ? plan.total + spent() : null;
        update();
        el('pin').focus({preventScroll:true});
        break;
      case 'lc-open': el('import').click(); break;
      case 'lc-save': save(); break;
      case 'lc-print': window.print(); break;
      case 'lc-start':
      case 'lc-example':
        checkpoint();
        job = button.id === 'lc-start' ? empty() : example();
        redraw();
        el('parts-0-0').focus({preventScroll:true});
        break;
    }
  });
  redraw();
})();
