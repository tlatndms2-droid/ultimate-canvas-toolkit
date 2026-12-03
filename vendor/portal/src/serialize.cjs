// Builds the same text as JSON.stringify(root, null, '\t'), but keeps the text (and its UTF-8
// bytes) of every node and edge that did not change since the previous call. A save after moving
// one card then re-serializes one card and joins the remembered pieces, instead of escaping and
// encoding the whole Canvas (72MB in the largest one) on the window's main thread.
//
// Anything this printer is not sure about (non-plain objects, toJSON, bigint, very deep nesting)
// makes it fall back to JSON.stringify for the whole root, so the result is always the native one.
const NATIVE = Symbol('use JSON.stringify');
const plain = value => { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; };
// Deep equality that also requires the same key order: the text depends on it.
function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const array = Array.isArray(a);
  if (array !== Array.isArray(b)) return false;
  if (array) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false; return true; }
  if (!plain(a) || !plain(b) || typeof a.toJSON === 'function') return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) { if (ka[i] !== kb[i]) return false; if (!same(a[ka[i]], b[kb[i]])) return false; }
  return true;
}
function createSerializer(clone) {
  const cache = new Map();
  let generation = 0, stats = { reused: 0, rebuilt: 0 };
  // One node or edge. `key` is where it sits (which nodes/edges array) plus its id.
  const element = (key, value, indent, out) => {
    let entry = cache.get(key);
    // The same key twice in one pass (duplicate id): print the second one without the cache.
    const duplicate = !!entry && entry.generation === generation;
    if (entry && !duplicate && entry.indent === indent && same(value, entry.snapshot)) { entry.generation = generation; stats.reused++; out.push(entry); return; }
    const raw = JSON.stringify(value, null, '\t');
    if (raw === undefined) throw NATIVE;
    entry = { snapshot: clone(value), text: indent ? raw.replace(/\n/g, '\n' + indent) : raw, bytes: null, indent, generation };
    if (!duplicate) cache.set(key, entry);
    stats.rebuilt++; out.push(entry);
  };
  // Appends the pieces for `value`. Returns false when JSON.stringify would leave the value out.
  const write = (value, indent, path, out, depth) => {
    if (value === null) { out.push('null'); return true; }
    const type = typeof value;
    if (type === 'string') { out.push(JSON.stringify(value)); return true; }
    if (type === 'number') { out.push(Number.isFinite(value) ? String(value) : 'null'); return true; }
    if (type === 'boolean') { out.push(value ? 'true' : 'false'); return true; }
    if (type === 'undefined' || type === 'function' || type === 'symbol') return false;
    if (type !== 'object' || depth > 64 || typeof value.toJSON === 'function') throw NATIVE;
    const inner = indent + '\t';
    if (Array.isArray(value)) {
      if (!value.length) { out.push('[]'); return true; }
      const cached = path !== null && (path.endsWith('/nodes') || path.endsWith('/edges'));
      out.push('[\n' + inner);
      for (let i = 0; i < value.length; i++) {
        if (i) out.push(',\n' + inner);
        const item = value[i];
        if (cached && item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string') element(path + '#' + item.id, item, inner, out);
        else if (!write(item, inner, null, out, depth + 1)) out.push('null');
      }
      out.push('\n' + indent + ']');
      return true;
    }
    if (!plain(value)) throw NATIVE;
    let any = false;
    for (const key of Object.keys(value)) {
      const mark = out.length;
      out.push((any ? ',\n' : '{\n') + inner + JSON.stringify(key) + ': ');
      if (write(value[key], inner, path === null ? null : path + '/' + key, out, depth + 1)) any = true; else out.length = mark;
    }
    out.push(any ? '\n' + indent + '}' : '{}');
    return true;
  };
  return {
    // Returns {text, bytes, stats}. `bytes()` gives the UTF-8 encoding of `text`, built from
    // remembered pieces; it is null when the native fallback was used.
    serialize(root) {
      generation++; stats = { reused: 0, rebuilt: 0 };
      const out = [];
      try { if (!write(root, '', '', out, 0)) throw NATIVE; }
      catch (error) { if (error !== NATIVE) throw error; cache.clear(); return { text: JSON.stringify(root, null, '\t'), bytes: null, stats: { reused: 0, rebuilt: 0, native: true } }; }
      for (const [key, entry] of cache) if (entry.generation !== generation) cache.delete(key);
      const text = out.map(part => typeof part === 'string' ? part : part.text).join('');
      const bytes = () => Buffer.concat(out.map(part => typeof part === 'string' ? Buffer.from(part, 'utf8') : (part.bytes ??= Buffer.from(part.text, 'utf8'))));
      return { text, bytes, stats };
    },
    clear() { cache.clear(); },
    get size() { return cache.size; },
  };
}
module.exports = { createSerializer, same };
