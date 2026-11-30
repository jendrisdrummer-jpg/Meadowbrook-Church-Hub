// Which blocks have words to change, for the "Edit text" route. Pure (no page, no browser), so it is tested on its own.
import { BLOCKS, has, richPlain } from '../site/registry.js';

// Every block that has words (text or rich text), in page order, grouped by section. Pure, so it is tested without a browser.
export function textItems(doc) {
  const out = [];
  const walk = (blocks, si, parentId) => {
    for (const b of blocks) {
      const def = has(BLOCKS, b.type) ? BLOCKS[b.type] : null;
      if (!def) continue;
      const fields = Object.entries(def.props).filter(([, k]) => k.k === 'text' || k.k === 'rich').map(([name, kind]) => ({ name, kind }));
      // An icon with no caption has no words to change (it is decoration), so it is left out of the list.
      if (b.type === 'icon' && !String(b.props.caption ?? '').trim()) continue;
      if (fields.length) {
        const first = fields.map((f) => (f.kind.k === 'rich' ? richPlain(b.props[f.name]) : String(b.props[f.name] ?? ''))).find((v) => v.trim());
        out.push({ id: b.id, si, type: b.type, label: def.label, fields, excerpt: (first || '').replace(/\s+/g, ' ').trim().slice(0, 90), parentId });
      }
      if (b.type === 'columns') b.props.cols.forEach((c) => walk(c, si, b.id));
    }
  };
  doc.sections.forEach((s, si) => walk(s.blocks, si, s.id));
  return out;
}
