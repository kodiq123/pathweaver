// Tiny, safe Markdown renderer for Claude's study guides (escapes all HTML first).
(function () {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" data-external="$2">$1</a>');
  }

  function render(md) {
    const lines = esc(md || '').split(/\r?\n/);
    const out = [];
    let list = null; // 'ul' | 'ol'
    let code = null;
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

    for (const line of lines) {
      const fence = line.match(/^```(\w*)/);
      if (fence) {
        if (code === null) { closeList(); code = []; out.push(`<pre data-lang="${fence[1]}"><code>`); }
        else { out.push(code.join('\n') + '</code></pre>'); code = null; }
        continue;
      }
      if (code !== null) { code.push(line); continue; }

      let m;
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) {
        closeList();
        const lvl = Math.min(m[1].length + 1, 5);
        out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`);
      } else if ((m = line.match(/^\s*[-*]\s+(.*)/))) {
        if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
        out.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
        if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
        out.push(`<li>${inline(m[1])}</li>`);
      } else if (/^\s*&gt;\s?/.test(line)) {
        closeList();
        out.push(`<blockquote>${inline(line.replace(/^\s*&gt;\s?/, ''))}</blockquote>`);
      } else if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
        closeList(); out.push('<hr/>');
      } else if (line.trim() === '') {
        closeList();
      } else {
        closeList();
        out.push(`<p>${inline(line)}</p>`);
      }
    }
    if (code !== null) out.push(code.join('\n') + '</code></pre>');
    closeList();
    return out.join('\n');
  }

  window.renderMarkdown = render;
})();
