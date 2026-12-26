(() => {
  'use strict';

  const $ = name => document.getElementById('ch-' + name);
  const days = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const weekMs = 604800000;
  const firstMonday = Date.UTC(1900, 0, 1);
  const lastDate = Date.UTC(9998, 11, 31);
  const all = 127;
  const iso = date => new Date(date).toISOString().slice(0, 10);
  const monday = date => date - (date - firstMonday) % weekMs;
  const today = () => {
    const t = new Date();
    return monday(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()));
  };
  const weekNo = date => (date - firstMonday) / weekMs;
  const dayDate = (date, day) => new Date(date + day * 86400000);
  const shown = (mask, day) => !!(mask & (1 << day));
  const stamp = date => new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  }).formatRange(new Date(date), dayDate(date, 6));

  const esc = val => String(val).replace(/[&<>"']/g, char => (
    {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]
  ));
  const plural = (n, label) => n + ' ' + label + (n === 1 ? '' : 's');
  const labelFor = (entry, index, type) => entry.name.trim() || type + ' ' + (index + 1);
  const imageX = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15"/></svg>';
  const fresh = () => ({version: 1, start: iso(today()), people: [], jobs: [], weeks: {}});
  const example = () => ({
    ...fresh(),
    people: [
      {id: 1, name: 'Sam', days: [103, 124]},
      {id: 2, name: 'Drew', days: [124, 103]},
      {id: 3, name: 'Alex', days: [59, 59]}
    ],
    jobs: [
      {id: 1, name: 'Dishes', minutes: 15, days: all, hard: false},
      {id: 2, name: 'Recycling', minutes: 10, days: 4, hard: false},
      {id: 3, name: 'Bathroom', minutes: 25, days: 2, hard: true},
      {id: 4, name: 'Laundry', minutes: 30, days: 32, hard: true},
      {id: 5, name: 'Vacuum', minutes: 20, days: 64, hard: true}
    ]
  });

  let plan = example();
  let current = 'people';
  let edited = false;
  const isPeople = () => current === 'people';
  const weekStart = () => Date.parse(plan.start);
  const emptyWeek = () => ({days: {}, pins: {}, rotation: 0});
  const thisWeek = () => plan.weeks[plan.start] || emptyWeek();
  const modifyWeek = () => plan.weeks[plan.start] ??= emptyWeek();
  const patternIndex = () => weekNo(weekStart()) % 2;
  const available = p => thisWeek().days[p.id] ?? p.days[patternIndex()];

  function personNames() {
    const names = plan.people.map((p, i) => labelFor(p, i, 'Person'));
    return names.map((n, i) => names.indexOf(n) === names.lastIndexOf(n) ? n : n + ' (' + (i + 1) + ')');
  }

  // Workload estimates are additive. A pinned assignment is counted only if feasible.
  function schedule() {
    const week = thisWeek();
    const names = personNames();
    const rotation = weekNo(weekStart()) + week.rotation;
    const loads = plan.people.map((p, i) => ({
      id:p.id, days:available(p), name:names[i], total:0, hard:0, daily:Array(7).fill(0)
    }));
    const rows = [];
    function give(row, person) {
      row.owner = person;
      person.total += row.job.minutes;
      person.daily[row.day] += row.job.minutes;
      person.hard += Number(row.job.hard);
    }

    days.forEach((_, day) => {
      const options = loads.filter(p => shown(p.days, day));
      plan.jobs.forEach((job, i) => {
        if (!shown(job.days, day)) return;
        const key = job.id + '-' + day;
        const row = {
          key, day, job, i, options, name:labelFor(job, i, 'Chore'),
          fixed:loads.find(p => p.id === week.pins[key])
        };
        if (row.fixed && options.includes(row.fixed)) give(row, row.fixed);
        rows.push(row);
      });
    });

    const free = rows.filter(r => !r.fixed && r.options.length > 0);
    free.sort((a, b) => b.job.hard - a.job.hard || a.options.length - b.options.length ||
      b.job.minutes - a.job.minutes || a.day - b.day);
    for (const row of free) {
      const n = row.options.length;
      const first = (rotation + row.i + row.day) % n;
      let best = row.options[first];
      for (let i = 1; i < n; i++) {
        const p = row.options[(first + i) % n];
        const compare = (row.job.hard && p.hard - best.hard) ||
          p.total - best.total || p.daily[row.day] - best.daily[row.day];
        if (compare < 0) best = p;
      }
      give(row, best);
    }
    return {loads, rows};
  }

  function board() {
    const {loads, rows} = schedule();
    const missing = rows.filter(row => !row.owner);
    const assigned = rows.length - missing.length;
    const minutes = loads.reduce((sum, p) => sum + p.total, 0);
    $('summary').textContent = assigned + ' of ' + rows.length + ' assigned · ' + minutes + ' min';
    $('schedule').textContent = stamp(weekStart());
    $('mix').disabled = !rows.some(r => !r.fixed && r.options.length > 1);
    $('print').disabled = !rows.length;
    $('totals').hidden = loads.length === 0;
    $('totals').innerHTML = loads.map(p => `
      <div class="ch-load"><strong>${esc(p.name)}</strong>
        <b>${p.total} min</b><span>${p.hard} hard</span>
      </div>`).join('');
    $('problem').hidden = !missing.length;
    const conflicts = missing.filter(row => row.fixed).length;
    $('problem').textContent = missing.length ?
      plural(missing.length, 'assignment') + ' open. ' +
        (conflicts ? 'Release or change unavailable pins. ' : '') +
        (missing.length > conflicts ? 'Add availability on the marked days.' : '') : '';
    $('tip').hidden = !loads.length || !rows.length;
    if (!rows.length) {
      $('board').innerHTML = '<div class="ch-empty">' +
        (plan.jobs.length ? 'Turn on a day for a chore to schedule it.' : 'Add chores to see your weekly schedule.') +
        '<button type="button" class="ch-text" id="ch-start-jobs">Edit chores →</button></div>';
      $('start-jobs').onclick = () => changeTab('jobs');
      return;
    }

    $('board').innerHTML = days.map((day, d) => {
      const list = rows.filter(r => r.day === d);
      const label = day + ' ' + dayDate(weekStart(), d).getUTCDate();
      return `<div class="ch-day">
        <h3>${label}</h3>
        <div>${list.length ? list.map(row => {
          const auto = row.fixed ? 'Auto' : row.owner ? esc(row.owner.name) + ' · Auto' : 'No one free';
          const options = loads.map(person => {
            const off = !row.options.includes(person);
            return `<option value="${person.id}" ${off ? 'disabled' : ''} ${row.fixed === person ? 'selected' : ''}>${off ?
              esc(person.name) + ' · Off' : 'Pin · ' + esc(person.name)}</option>`;
          }).join('');
          return `<div class="ch-row ${row.owner ? '' : 'ch-conflict'}">
            <span class="ch-what">${esc(row.name)}${row.job.hard ? ' <small>Hard</small>' : ''}</span>
            <span class="ch-duration">${row.job.minutes} min</span>
            <select data-pin="${row.key}" class="${row.fixed ? 'ch-pinned' : ''}" aria-label="Assign ${esc(row.name)} on ${label}"
              ${row.options.length || row.fixed ? '' : 'disabled'}>
              <option value="">${auto}</option>${options}
            </select>
            <span class="ch-paper-name">${row.owner ? esc(row.owner.name) : 'Unassigned'}</span>
          </div>`;
        }).join('') : '<span class="ch-rest">No chores</span>'}</div>
      </div>`;
    }).join('');
  }

  function scopeHint() {
    const mode = $('scope').value;
    const text = {
      once: 'Blue days are available. Changes affect this week only.',
      weekly: 'Edit the repeating days in blue. Changing a person’s pattern applies it every week and replaces their exception this week.',
      alternate: 'Edit the repeating days in blue. Changes apply every two weeks and replace this week’s exception for that person.'
    };
    $('scope-hint').textContent = text[mode];
  }

  function itemEditor(item, i) {
    const person = isPeople();
    const type = person ? 'Person' : 'Chore';
    const name = esc(labelFor(item, i, type));
    const once = $('scope').value === 'once';
    const mask = person ? (once ? available(item) : item.days[patternIndex()]) : item.days;
    const override = person && once && Object.hasOwn(thisWeek().days, item.id);
    const isAlternating = person && item.days[0] !== item.days[1];
    const status = person
      ? (override ? 'This week only' : isAlternating ? 'Alternating shifts' : 'Weekly')
      : (mask ? plural(days.filter((_, d) => shown(mask, d)).length, 'day') + ' a week' : 'Paused');
    return `<div class="ch-entry" data-id="${item.id}">
      <div class="ch-name-row">
        <input data-name aria-label="${type} ${i + 1} name" placeholder="${type} ${i + 1}" value="${esc(item.name)}" maxlength="80" autocomplete="off">
        ${person ? '' : `<label class="ch-time"><input data-minutes type="number" min="1" max="1440"
          aria-label="Minutes for ${name}" required value="${item.minutes}"> min</label>`}
        <button type="button" data-delete aria-label="Remove ${name}" title="Remove ${name}">${imageX}</button>
      </div>
      <div class="ch-switches" role="group" aria-label="${name} ${person ? 'availability' : 'schedule'}">
        ${days.map((day, d) => `<button type="button" data-day="${d}" aria-pressed="${shown(mask, d)}">${day}</button>`).join('')}
      </div>
      <div class="ch-entry-foot"><span>${status}${person && !mask ? ' · Away' : ''}</span>
        ${person ? (override ? '<button type="button" data-revert class="ch-text">Reset to pattern</button>' : '') :
        `<label><input type="checkbox" data-hard ${item.hard ? 'checked' : ''}> Hard job</label>`}
      </div>
    </div>`;
  }

  function editor() {
    $('reset').textContent = plan.people.length || plan.jobs.length ? 'Start empty' : 'Load example';
    $('people').setAttribute('aria-pressed', isPeople());
    $('jobs').setAttribute('aria-pressed', !isPeople());
    $('people-count').textContent = plan.people.length;
    $('jobs-count').textContent = plan.jobs.length;
    $('availability').hidden = !isPeople();
    $('task-hint').hidden = isPeople();
    $('add').textContent = isPeople() ? '+ Add person' : '+ Add chore';
    scopeHint();
    $('list').innerHTML = plan[current].map(itemEditor).join('');
  }

  function changeTab(tab) {
    current = tab;
    editor();
    $(tab).focus({preventScroll:true});
    if ($('setup').getBoundingClientRect().top < 0) $(tab).scrollIntoView({block:'center'});
  }

  function note(text, error = false) {
    $('alert').hidden = !error;
    $('alert').textContent = error ? text : '';
    if (!error) $('hint').textContent = text;
  }

  function changed() {
    edited = true;
    note('Changes are in this tab. Save plan downloads a copy you can open next time.');
    board();
  }

  function moveWeek(date) {
    if (!Number.isFinite(date) || date < firstMonday || date > lastDate) {
      $('start').value = plan.start;
      return;
    }
    plan.start = iso(monday(date));
    $('start').value = plan.start;
    $('prev').disabled = weekStart() <= firstMonday;
    $('next').disabled = weekStart() + weekMs > lastDate;
    $('scope').value = 'once';
    editor();
    board();
  }

  $('people').onclick = () => changeTab('people');
  $('jobs').onclick = () => changeTab('jobs');
  $('scope').onchange = editor;
  $('start').onchange = () => moveWeek(Date.parse($('start').value));
  $('prev').onclick = () => moveWeek(weekStart() - weekMs);
  $('next').onclick = () => moveWeek(weekStart() + weekMs);
  $('today').onclick = () => moveWeek(today());
  $('mix').onclick = () => {
    modifyWeek().rotation++;
    changed();
  };
  $('print').onclick = () => window.print();
  $('add').onclick = () => {
    const entries = plan[current];
    const id = entries.reduce((max, item) => Math.max(max, item.id), 0) + 1;
    entries.push(isPeople() ? {id, name:'', days:[all, all]} :
      {id, name:'', days:1, minutes:15, hard:false});
    editor();
    changed();
    $('list').querySelector('.ch-entry:last-child [data-name]').focus();
  };

  function entryFor(target) {
    return plan[current].find(item => item.id === Number(target.closest('.ch-entry').dataset.id));
  }
  $('list').oninput = e => {
    const input = e.target;
    const entry = entryFor(input);
    if (input.hasAttribute('data-name')) {
      entry.name = input.value;
      const el = input.closest('.ch-entry');
      const name = labelFor(entry, plan[current].indexOf(entry), isPeople() ? 'Person' : 'Chore');
      el.querySelector('[data-delete]').setAttribute('aria-label', 'Remove ' + name);
      el.querySelector('[data-delete]').title = 'Remove ' + name;
      el.querySelector('.ch-switches').setAttribute('aria-label', name + (isPeople() ? ' availability' : ' schedule'));
      el.querySelector('[data-minutes]')?.setAttribute('aria-label', 'Minutes for ' + name);
    } else if (input.hasAttribute('data-minutes')) {
      if (!input.validity.valid) return;
      entry.minutes = input.valueAsNumber;
    } else if (input.hasAttribute('data-hard')) {
      entry.hard = input.checked;
    } else return;
    changed();
  };
  $('list').addEventListener('focusout', e => {
    if (e.target.hasAttribute('data-minutes') && !e.target.validity.valid) {
      e.target.value = entryFor(e.target).minutes;
      note('Use a whole number from 1 to 1,440 minutes. The last valid duration is still in effect.', true);
    }
  });

  $('list').onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    const item = entryFor(button);
    const idx = plan[current].indexOf(item);
    const key = item.id;
    const d = button.dataset.day;
    if (button.hasAttribute('data-delete')) {
      for (const week of Object.values(plan.weeks)) {
        if (isPeople()) delete week.days[key];
        for (const [pin, id] of Object.entries(week.pins)) {
          if (isPeople() ? id === key : pin.startsWith(key + '-')) delete week.pins[pin];
        }
      }
      plan[current].splice(idx, 1);
    } else if (button.hasAttribute('data-revert')) {
      delete modifyWeek().days[key];
    } else if (d !== undefined) {
      if (isPeople()) {
        const mode = $('scope').value;
        const mask = (mode === 'once' ? available(item) : item.days[patternIndex()]) ^ (1 << Number(d));
        if (mode === 'weekly') item.days = [mask, mask];
        if (mode === 'alternate') item.days[patternIndex()] = mask;
        const overrides = modifyWeek().days;
        if (mask === item.days[patternIndex()]) delete overrides[key];
        else overrides[key] = mask;
      } else {
        item.days ^= 1 << Number(d);
      }
    }
    editor();
    changed();
    const row = $('list').querySelector(`[data-id="${key}"]`);
    (row?.querySelector(d !== undefined ? `[data-day="${d}"]` : '[data-name]') || $('add')).focus({preventScroll:true});
  };

  $('board').onchange = e => {
    const select = e.target;
    const key = select.dataset.pin;
    if (select.value) modifyWeek().pins[key] = Number(select.value);
    else delete modifyWeek().pins[key];
    changed();
    $('board').querySelector(`[data-pin="${key}"]`)?.focus({preventScroll:true});
  };

  function reset(next, text) {
    plan = next;
    current = 'people';
    edited = false;
    moveWeek(Date.parse(plan.start));
    note(text);
  }
  const mayReplace = () => !edited || window.confirm('Replace your unsaved plan? Save a copy first if you need it later.');
  $('reset').onclick = () => {
    if (!mayReplace()) return;
    if (!plan.people.length && !plan.jobs.length) reset(example(), 'Example loaded. Edit the names, shifts and chores to try it out.');
    else reset(fresh(), 'Add people, then choose Chores to build your first week.');
  };
  $('save').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(plan)], {type:'application/json'}));
    link.download = 'chore-plan-' + plan.start + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    edited = false;
    note('Plan file prepared. Keep it private and use Open plan to continue another week.');
  };

  function readPlan(raw) {
    const check = ok => { if (!ok) throw new Error('Invalid plan'); };
    const dict = val => val && typeof val === 'object' && !Array.isArray(val);
    const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    const validWeek = date => {
      const n = Date.parse(date);
      return typeof date === 'string' && n >= firstMonday && n <= lastDate && iso(monday(n)) === date;
    };
    check(dict(raw) && raw.version === 1 && validWeek(raw.start) && dict(raw.weeks));
    const clean = {...fresh(), start:raw.start};
    const ids = {people: new Set(), jobs: new Set()};
    for (const group of ['people', 'jobs']) {
      check(Array.isArray(raw[group]));
      for (const item of raw[group]) {
        check(dict(item) && int(item.id, 1, 1e9) && !ids[group].has(item.id));
        check(typeof item.name === 'string' && item.name.length <= 80);
        ids[group].add(item.id);
        const {id, name, days, minutes, hard} = item;
        if (group === 'people') {
          check(Array.isArray(days) && days.length === 2 && days.every(mask => int(mask, 0, all)));
          clean.people.push({id, name, days});
        } else {
          check(int(days, 0, all) && int(minutes, 1, 1440) && typeof hard === 'boolean');
          clean.jobs.push({id, name, days, minutes, hard});
        }
      }
    }
    check(clean.people.length <= 250 && clean.jobs.length <= 1000 &&
      clean.jobs.length * clean.people.length <= 20000);
    for (const [date, week] of Object.entries(raw.weeks)) {
      check(validWeek(date) && dict(week) && dict(week.days) && dict(week.pins) && int(week.rotation, 0, 1e9));
      const target = clean.weeks[date] = emptyWeek();
      target.rotation = week.rotation;
      for (const [key, mask] of Object.entries(week.days)) {
        check(String(Number(key)) === key && ids.people.has(Number(key)) && int(mask, 0, all));
        target.days[key] = mask;
      }
      for (const [key, person] of Object.entries(week.pins)) {
        check(/^[1-9]\d*-[0-6]$/.test(key) && ids.jobs.has(Number(key.split('-')[0])) && ids.people.has(person));
        target.pins[key] = person;
      }
    }
    return clean;
  }

  $('open').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const file = $('file').files[0];
    if (!file) return;
    $('file').value = '';
    try {
      if (file.size > 5000000) throw new Error('File too large');
      const next = readPlan(JSON.parse(await file.text()));
      if (mayReplace()) reset(next, 'Plan opened. Save a new copy after making changes.');
    } catch {
      note('Could not open that file. Choose a JSON file saved by this chore planner.', true);
    }
  };
  moveWeek(today());
})();
