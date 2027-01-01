(function (global) {
  'use strict';

  function normalize(value) {
    return String(value || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function titleInfo(value) {
    const original = String(value || '').trim();
    const tags = /^(?:es|en|pt|esp|eng|por|lat|latino|ingles|portugues|espanol|castellano|dual|multi|sub|subtitulado|doblado|4k|uhd|fhd|hd|sd|2160p|1080p|720p|480p|web dl|webrip|bluray|remux|hdr|cam|hevc|x264|x265)(?: |$)/;
    const year = original.match(/(?:\(|\[)((?:19|20)\d{2})(?:\)|\])/);
    let title = original.replace(/\s*[(\[]([^()[\]]+)[)\]]/g, (group, label) => {
      const text = normalize(label);
      return /^(?:19|20)\d{2}$/.test(text) || tags.test(text) ? '' : group;
    });
    title = title.replace(/^([^|:]+)[|:]\s*/, (prefix, label) => tags.test(normalize(label)) ? '' : prefix);
    const words = normalize(title).split(' ');
    while (words.length > 1 && tags.test(words[words.length - 1])) words.pop();
    return { title: words.join(' '), year: year ? year[1] : '' };
  }

  function oneEditApart(left, right) {
    if (Math.abs(left.length - right.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (left.length >= right.length) i++;
      if (right.length >= left.length) j++;
    }
    return edits + (left.length - i) + (right.length - j) === 1;
  }

  function score(entry, query, queryWords) {
    const title = entry.title;
    if (entry.name === query) return -1;
    if (title === query) return 0;
    if (title.startsWith(query + ' ')) return 1;
    if (title.startsWith(query)) return 2;
    if (entry.name.includes(query)) return 3;
    if (queryWords.every(word => entry.words.some(part => part.startsWith(word)))) return 4;
    if (queryWords.every(word => entry.words.some(part => part.startsWith(word) ||
      (word.length >= 4 && oneEditApart(word, part))))) return 5;
    return Infinity;
  }

  function searchIndex(items) {
    return items.map(item => {
      const name = normalize(item.name);
      const title = titleInfo(item.name).title;
      return { item, name, title, words: name.split(' ') };
    });
  }

  function ranked(index, input) {
    const query = normalize(input);
    if (!query) return [];
    const words = query.split(' ');
    return index.map((entry, order) => ({ entry, order, rank: score(entry, query, words) }))
      .filter(match => match.rank < Infinity)
      .sort((a, b) => a.rank - b.rank || a.entry.title.length - b.entry.title.length || a.order - b.order)
      .map(match => match.entry.item);
  }

  function sameTitle(selected, items) {
    const target = titleInfo(selected.name);
    if (!target.title) return [];
    const matches = items.map(item => ({ item, info: titleInfo(item.name) }))
      .filter(entry => entry.info.title === target.title);
    const years = new Set(matches.map(entry => entry.info.year).filter(Boolean));
    return matches.filter(({ info }) => {
      if (target.year && info.year) return target.year === info.year;
      return (!info.year && !target.year) || years.size <= 1;
    }).map(entry => entry.item);
  }

  global.VodDiscovery = { searchIndex, ranked, sameTitle };
})(window);
