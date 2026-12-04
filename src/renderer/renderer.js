/* MD Viewer renderer: GitHub-style markdown rendering */

const body = document.body;
const mdEl = document.getElementById('markdown-body');
const emptyEl = document.getElementById('empty-state');
const fileLabel = document.getElementById('file-label');
const toast = document.getElementById('toast');
const recentList = document.getElementById('recent-list');
const recentWrap = document.getElementById('recent-wrap');

let currentFile = null; // { path, name, dir, content }

// ---------- marked configuration (GitHub-flavored) ----------
const hasMarked = typeof window.marked !== 'undefined';

function setupMarked(hljsLib) {
  if (!hasMarked) return;
  const extensions = [];
  if (hljsLib && window.markedHighlight) {
    extensions.push(
      window.markedHighlight.markedHighlight((code, lang) => {
        if (lang && hljsLib.getLanguage(lang)) {
          try {
            return hljsLib.highlight(code, { language: lang, ignoreIllegals: true }).value;
          } catch { /* fall through */ }
        }
        return hljsLib.highlightAuto(code).value;
      })
    );
  }
  window.marked.use({
    gfm: true, // tables, strikethrough, autolinks, task lists
    breaks: false, // GitHub does not treat single newlines as <br>
    extensions,
  });
}

// Add ids to headings ourselves (marked >= v12 dropped headerIds option)
function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

// ---------- theme ----------
function applyTheme(theme) {
  const dark = theme === 'dark';
  body.classList.toggle('theme-dark', dark);
  body.classList.toggle('theme-light', !dark);
  document.getElementById('css-md-light').disabled = dark;
  document.getElementById('css-md-dark').disabled = !dark;
  document.getElementById('hljs-light').disabled = dark;
  document.getElementById('hljs-dark').disabled = !dark;
  document.getElementById('btn-theme').textContent = dark ? '☀️' : '🌙';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

document.getElementById('btn-theme').addEventListener('click', async () => {
  const s = await window.api.getSettings();
  const next = s.theme === 'dark' ? 'light' : 'dark';
  await window.api.setSettings({ theme: next });
  applyTheme(next);
});

// ---------- toast ----------
let toastTimer = null;
function showToast(msg) {
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 4000);
}

// ---------- rendering ----------
function renderMarkdown(data) {
  currentFile = data;
  fileLabel.textContent = data.name;
  fileLabel.title = data.path;
  document.title = `${data.name} — MD Viewer`;

  if (hasMarked) {
    mdEl.innerHTML = window.marked.parse(data.content);
  } else {
    // fallback: plain text
    mdEl.textContent = data.content;
  }

  decorateCodeBlocks(mdEl);
  fixLinks(mdEl, data.dir);
  addHeadingAnchors(mdEl);

  emptyEl.hidden = true;
  mdEl.hidden = false;
  window.scrollTo(0, 0);
  window.api.notifyOpened(data.path);
  refreshRecent();
}

// GitHub-like code block chrome + copy button
function decorateCodeBlocks(root) {
  root.querySelectorAll('pre').forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code) return;
    const cls = Array.from(code.classList).find((c) => c.startsWith('language-'));
    const lang = cls ? cls.replace('language-', '') : '';

    pre.classList.add('mdv-pre');
    const wrap = document.createElement('div');
    wrap.className = 'mdv-code-wrap';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    const bar = document.createElement('div');
    bar.className = 'mdv-code-bar';
    bar.innerHTML =
      `<span class="mdv-code-lang">${escapeHtml(lang || 'text')}</span>` +
      `<button class="mdv-copy" type="button">Копировать</button>`;
    wrap.insertBefore(bar, pre);

    bar.querySelector('.mdv-copy').addEventListener('click', async (e) => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        e.target.textContent = 'Скопировано ✓';
        setTimeout(() => (e.target.textContent = 'Копировать'), 1500);
      } catch {
        e.target.textContent = 'Ошибка';
      }
    });
  });

  // Task lists like GitHub (checkboxes disabled for reading)
  root.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.disabled = true;
  });
}

// Make relative links/images work against the file's directory
function fixLinks(root, dir) {
  const base = 'file://' + dir.replace(/\\/g, '/') + '/';
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    } else if (href.startsWith('#')) {
      // in-page anchor: handled natively
    } else if (!href.startsWith('file://') && !href.startsWith('mailto:')) {
      a.href = resolveRelative(base, href);
    }
  });
  root.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!/^([a-z]+:|\/\/)/i.test(src)) {
      img.src = resolveRelative(base, src);
    }
    img.loading = 'lazy';
  });
}

function resolveRelative(base, href) {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

// GitHub-like hover anchor on headings (and generate ids like GitHub does)
function addHeadingAnchors(root) {
  const used = new Set();
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    if (!h.id) {
      let id = slugify(h.textContent || '');
      if (!id) id = 'section';
      let unique = id;
      let i = 1;
      while (used.has(unique)) unique = `${id}-${i++}`;
      used.add(unique);
      h.id = unique;
    }
    const a = document.createElement('a');
    a.className = 'mdv-anchor';
    a.href = '#' + h.id;
    a.textContent = '#';
    a.setAttribute('aria-hidden', 'true');
    h.appendChild(a);
  });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ---------- recent files ----------
async function refreshRecent() {
  try {
    const recent = await window.api.getRecent();
    recentList.innerHTML = '';
    recentWrap.hidden = recent.length === 0;
    for (const p of recent) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.className = 'recent-item';
      btn.textContent = p;
      btn.title = p;
      btn.addEventListener('click', () => openPath(p));
      li.appendChild(btn);
      recentList.appendChild(li);
    }
  } catch { /* ignore */ }
}

async function openPath(p) {
  try {
    const data = await window.api.readFile(p);
    renderMarkdown(data);
  } catch (e) {
    showToast(`Не удалось открыть ${p}: ${e.message || e}`);
  }
}

// ---------- toolbar actions ----------
document.getElementById('btn-open').addEventListener('click', () => window.api.openFileDialog());
document.getElementById('btn-open-2').addEventListener('click', () => window.api.openFileDialog());
document.getElementById('btn-reload').addEventListener('click', () => {
  if (currentFile) openPath(currentFile.path);
});
document.getElementById('btn-folder').addEventListener('click', () => {
  if (currentFile) window.api.showInFolder(currentFile.path);
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    window.api.openFileDialog();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r' && currentFile) {
    e.preventDefault();
    openPath(currentFile.path);
  }
});

// Drag & drop a .md file onto the window
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f && f.path) openPath(f.path);
});

// ---------- events from main process ----------
window.api.onFileOpened((data) => renderMarkdown(data));
window.api.onFileError((msg) => showToast(msg));

// ---------- startup ----------
(async () => {
  const s = await window.api.getSettings().catch(() => ({}));
  applyTheme(s.theme === 'dark' ? 'dark' : 'light');
  await refreshRecent();

  // Load highlight.js asynchronously; re-render the current file once it's ready
  let hljsLib = null;
  try {
    hljsLib = await window.loadHljs();
  } catch (e) {
    console.warn('highlight.js failed to load:', e);
  }
  setupMarked(hljsLib);
  if (currentFile) renderMarkdown(currentFile);

  // Restore last opened file (unless main process already sent one via CLI)
  if (!currentFile && s.lastFile) {
    openPath(s.lastFile);
  }
})();
