// Help center + contextual help. All text lives in /help.json (content/help.json); this file only renders and searches it.
(function (root) {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const norm = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(ies)$/, "y").replace(/(?<=..)s$/, "");
  const toks = (s) => String(s).split(/[\s\-/,.?!()“”"':;]+/).map(norm).filter(Boolean);
  /** Search articles + glossary. Every query word must match (prefix match). Ranked: title > tags > body. */
  function search(content, q) {
    const words = toks(q); if (!words.length) return [];
    const items = [...content.articles.map((a) => ({ kind: "article", id: a.id, title: a.title, section: a.section, tags: a.tags || "", body: a.body.join(" ") })),
      ...content.glossary.map((g) => ({ kind: "glossary", id: "g-" + norm(g.term), title: g.term, section: "Glossary", tags: "", body: g.def }))];
    const out = [];
    for (const it of items) {
      const T = toks(it.title), G = toks(it.tags), B = toks(it.body); let score = 0, all = true;
      for (const w of words) { const m = (arr) => arr.some((x) => x.startsWith(w));
        const s = (m(T) ? 5 : 0) + (m(G) ? 3 : 0) + (m(B) ? 1 : 0); if (!s) { all = false; break; } score += s; }
      if (all) out.push({ ...it, score });
    }
    return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  }
  const whyBox = (w, id, open) => `<details class="why" id="why-${id}"${open ? " open" : ""}><summary>Why?${w.t ? " · " + esc(w.t) : ""}</summary><div class="whyb"><p><b>Why this works.</b> ${esc(w.why)}</p><p><b>Things to think about</b></p><ul>${w.think.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p class="def"><b>A sensible default:</b> ${esc(w.def)}</p></div></details>`;
  const api = { search, toks, esc, data: null,
    load() { if (!api._p) api._p = fetch("/help.json?v=__V__", { cache: "default" }).then((r) => r.json()).then((d) => (api.data = d)); return api._p; },
    whyFor(step) { const d = api.data; if (!d) return ""; return (d.steps[step] || []).map((k, i) => whyBox(d.why[k], step + (i ? i + 1 : ""))).join(""); },
    tip(key) { const d = api.data; const s = d && d.settings[key]; if (!s) return "<p>No help for this yet.</p>";
      return `<p>${esc(s.text)}</p>${s.why && d.why[s.why] ? whyBox(d.why[s.why], "tip-" + key) : ""}<p><a href="/help?q=${encodeURIComponent(key.split(".")[0])}">More in Help</a></p>`; },
    page(q, demo) { const d = api.data; const art = (a) => `<details class="hart" id="${a.id}"${q ? "" : ""}><summary>${esc(a.title)}${a.audience === "kids" ? ' <span class="badge">For kids</span>' : ""}</summary><div class="whyb">${a.body.map((p) => `<p>${esc(p)}</p>`).join("")}</div></details>`;
      let body;
      if (q && q.trim()) { const r = search(d, q);
        body = `<p class="mut" id="hcount" role="status">${r.length} result${r.length === 1 ? "" : "s"} for “${esc(q)}”</p>` + (r.length ? r.map((x) => x.kind === "article" ? art(d.articles.find((a) => a.id === x.id)).replace("<details", "<details open") : `<div class="card hg"><b>${esc(x.title)}</b> <span class="mut">Glossary</span><p>${esc(x.body)}</p></div>`).join("")
          : `<div class="card">Nothing matched. Try fewer words, like “miss”, “screen” or “offline”.</div>`);
      } else body = ["Getting started", "FAQ", "Troubleshooting"].map((s) => `<h2 class="hsec">${s}</h2>` + d.articles.filter((a) => a.section === s).map(art).join("")).join("")
        + `<h2 class="hsec">Glossary</h2><dl class="gl">${d.glossary.map((g) => `<dt id="g-${norm(g.term)}">${esc(g.term)}</dt><dd>${esc(g.def)}</dd>`).join("")}</dl>`;
      return `<div class="row sp" style="margin-bottom:12px"><div style="font-size:22px;font-weight:900">Help</div><a class="gear" href="/" id="hback">← Back</a></div>
        <form id="hform" role="search" class="hsearch"><label for="hq" class="sr">Search help</label><input id="hq" type="search" placeholder="Search help (e.g. screen time, offline)" value="${esc(q || "")}" autocomplete="off"><button class="seg on" type="submit">Search</button></form>
        ${demo ? `<div class="card mut">In demo mode, Help works the same: tap ? next to any setting or Why? on any setup step.</div>` : ""}${body}`; },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ChoresHelp = api;
})(typeof window !== "undefined" ? window : globalThis);
