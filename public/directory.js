(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const field = el('search');
  const category = el('tool-category');
  const batch = 12;
  let limit = batch, results = [];

  // Index the static links once. Every search includes items beyond the current page.
  function words(text) {
    return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
      .replace(/(\d)\s*[x×]\s*(?=\d)/g, '$1 ')
      .match(/[\p{L}\p{N}]+/gu) || [];
  }

  function singular(word) {
    if (word.length < 4) return word;
    if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
    if (/(?:sh|ch|x|ss)es$/.test(word)) return word.slice(0, -2);
    return /[^su]s$/.test(word) ? word.slice(0, -1) : word;
  }

  const catalog = [...el('tool-list').querySelectorAll('[data-search]')].map(node => {
    const group = node.dataset.category?.trim() || 'Other';
    const copy = [...node.querySelectorAll('h3, p')].map(element => element.textContent);
    const tokens = words([...copy, node.dataset.search, group].join(' '));
    const index = [...new Set([...tokens, ...tokens.map(singular)])];
    return {node, group, index};
  });
  const groups = [...new Set(catalog.map(item => item.group))].sort((a,b) => a.localeCompare(b));
  if (catalog.length > 6 && groups.length > 1) {
    groups.forEach(group => category.add(new Option(group, group)));
    category.hidden = false;
  }
  el('filter-controls').hidden = false;

  function render() {
    const query = [...new Set(words(field.value))].map(word => [word, singular(word)]);
    const group = category.value;
    results = [];
    for (const {node, group: itemGroup, index} of catalog) {
      const match = (!group || itemGroup === group) && query.every(([word, root]) =>
        index.some(term => (word.length > 3 ? term.includes(word) : term.startsWith(word)) || term === root));
      const hide = !match || results.length >= limit;
      if (match) results.push(node);
      if (node.hidden !== hide) node.hidden = hide;
    }
    const total = results.length;
    const shown = Math.min(total, limit);
    el('result-heading').textContent = query.length || group ? 'Results' : 'All tools';
    el('matches').textContent = total;
    el('no-results').hidden = total !== 0;
    el('more-results').hidden = shown === total;
    el('tool-progress').textContent = 'Showing ' + shown + ' of ' + total;
    el('tool-status').textContent = total === 1 ? '1 tool found.' :
      total + ' tools found.' + (shown < total ? ' Showing the first ' + shown + '.' : '');
  }

  // Returning via Back restores the catalog without sending a query or storing a cookie.
  function remember() {
    try {
      const directory = {search:field.value, group:category.value, limit};
      history.replaceState({...history.state, directory}, '');
    } catch {
      // Restricted file previews may disable the History API.
    }
  }

  function restore() {
    const saved = history.state?.directory;
    if (saved) {
      field.value = saved.search;
      category.value = !category.hidden && groups.includes(saved.group) ? saved.group : '';
      limit = Number.isInteger(saved.limit) ? Math.max(batch, saved.limit) : batch;
    }
    render();
  }

  function filter() {
    limit = batch;
    render();
    remember();
  }

  field.addEventListener('input', filter);
  category.addEventListener('change', filter);
  el('show-more').onclick = () => {
    const first = results[limit];
    limit += batch;
    render();
    remember();
    // Newly inserted links precede the button in tab order.
    first?.focus({preventScroll:true});
    first?.scrollIntoView({block:'nearest'});
  };
  el('reset-search').onclick = () => {
    field.value = category.value = '';
    filter();
    field.focus();
  };
  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && results.length === 1) results[0].click();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (field.value) field.value = '';
      else category.value = '';
      filter();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        event.target.matches('input,textarea,select,[contenteditable]')) return;
    event.preventDefault();
    field.focus();
  });
  addEventListener('pageshow', restore);
  restore();
})();
