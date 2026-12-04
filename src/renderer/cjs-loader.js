/* Minimal CommonJS loader for highlight.js (CJS build) in a sandboxed renderer.
   Fetches module sources over file://, resolves require() calls two-phase
   (load deps first, then execute), and exposes window.loadHljs(). */
(function () {
  const BASE = '../../node_modules/highlight.js/lib/';

  async function fetchText(relPath) {
    const r = await fetch(BASE + relPath);
    if (!r.ok) throw new Error('Failed to load ' + relPath);
    return r.text();
  }

  // resolve './languages/python' or 'core' -> path relative to lib/
  function resolve(fromDir, id) {
    let p;
    if (id.startsWith('./')) p = fromDir + id.slice(2);
    else p = id;
    if (!p.endsWith('.js')) p += '.js';
    const out = [];
    for (const seg of p.split('/')) {
      if (seg === '..') out.pop();
      else if (seg !== '.' && seg !== '') out.push(seg);
    }
    return out.join('/');
  }

  const modules = {}; // rel -> { ready, mod }

  async function loadModule(rel) {
    if (modules[rel]) return modules[rel].ready;
    const entry = {};
    modules[rel] = entry;
    entry.ready = (async () => {
      const code = await fetchText(rel);
      const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
      const deps = [...code.matchAll(/require\(\s*(['"])([^'"]+)\1\s*\)/g)].map((m) => m[2]);
      await Promise.all(deps.map((d) => loadModule(resolve(dir, d))));
      const mod = { exports: {} };
      entry.mod = mod;
      const fn = new Function('module', 'exports', 'require', code);
      fn(mod, mod.exports, (dep) => modules[resolve(dir, dep)].mod.exports);
      return mod.exports;
    })();
    return entry.ready;
  }

  window.loadHljs = function () {
    return loadModule('common.js');
  };
})();
