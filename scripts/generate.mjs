#!/usr/bin/env node
// Generates the Technical Spec / Brutalist profile README + SVG assets for moromerx/moromerx.
// Pure Node.js 20+, no external dependencies.
//
//   node scripts/generate.mjs
//
// Env overrides (handy for local testing):
//   BLOG_FEED_URL   feed to read (default: <blogUrl>/feed.xml)
//   AVATAR_URL      avatar to embed (default: https://github.com/<username>.png?size=240)

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "assets");


// ---------- design tokens (Style 1: Technical Spec / Brutalist) ----------
const C = {
  canvas: "#0d1117",
  panel: "#0a0a0a",
  border: "#2e2e2e",
  accent: "#ff5500",
  white: "#ffffff",
  text: "#f2f2f2",
  bio: "#d6d6d6",
  body: "#b5b5b5",
  bar: "#9a9a9a",
  dim: "#8a8a8a",
  faint: "#6e6e6e",
};
const MONO = "'IBM Plex Mono', 'DejaVu Sans Mono', 'Liberation Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const DISPLAY = "'Space Grotesk', 'Inter', 'Segoe UI', Helvetica, Arial, sans-serif";
const COL_W = 440; // each column of the two-column row
const FULL_W = 896; // hero / full-width sections
const BAR_H = 34; // section header strip height
const PAD = 24; // inner horizontal padding of the lower cards
const TICK = 9; // corner tick inset from the panel edge

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const decodeEntities = (s) =>
  String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();

// Monospace text is a fixed 0.6em per glyph (IBM Plex Mono, DejaVu/Liberation Mono).
const monoWidth = (str, size, spacing = 0) => String(str).length * (size * 0.6 + spacing);

// Rough text width estimate for the grotesque display font (used only for layout).
function displayWidth(str, size, weight = 700) {
  let w = 0;
  for (const ch of String(str)) {
    if ("iljtfrI.,:;'|! ".includes(ch)) w += ch === " " ? 0.27 : 0.31;
    else if ("mwMW@".includes(ch)) w += 0.86;
    else if (/[A-Z]/.test(ch)) w += 0.67;
    else if (/[0-9]/.test(ch)) w += 0.58;
    else if ("-–—·".includes(ch)) w += 0.4;
    else w += 0.54;
  }
  return w * size * (weight >= 600 ? 1.0 : 0.97);
}

function wrapText(str, maxWidth, size, measure = monoWidth, maxLines = 3) {
  const words = String(str).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? cur + " " + word : word;
    if (measure(next, size) <= maxWidth || !cur) cur = next;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last && measure(last + "…", size) > maxWidth) last = last.replace(/\s*\S+$/, "");
    kept[maxLines - 1] = last + "…";
    return kept;
  }
  return lines;
}

async function fetchWithTimeout(url, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { "user-agent": "moromerx-profile-generator" },
    });
    if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function writeIfChanged(file, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  if (existsSync(file)) {
    const old = await readFile(file);
    if (old.equals(buf)) return false;
  }
  await writeFile(file, buf);
  return true;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(d) {
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
}

// ---------- data ----------
async function loadConfig() {
  return JSON.parse(await readFile(path.join(ROOT, "profile.config.json"), "utf8"));
}

function parseFeed(xml, blogUrl) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const tag = (block, name) => {
    const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + name + ">", "i"));
    return m ? decodeEntities(m[1]) : "";
  };
  const site = new URL(blogUrl);
  for (const b of blocks) {
    const title = tag(b, "title");
    let link = tag(b, "link");
    if (!link) {
      const m = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      link = m ? decodeEntities(m[1]) : "";
    }
    const dateStr = tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date");
    const summary = tag(b, "description") || tag(b, "summary");
    const cats = [...b.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)].map((m) => decodeEntities(m[1])).filter(Boolean);
    if (!title || !link) continue;
    // The feed advertises an old host (moromerx-blog.vercel.app, which 404s),
    // so keep only the path and serve it from the configured blog URL.
    let url;
    try {
      const u = new URL(link, site);
      url = site.origin + u.pathname + u.search;
    } catch {
      continue;
    }
    const date = dateStr ? new Date(dateStr) : null;
    items.push({
      title,
      url,
      date: date && !isNaN(date) ? date.toISOString() : null,
      summary: summary.replace(/<[^>]+>/g, "").trim(),
      tags: cats,
    });
  }
  items.sort((a, b) => (b.date ? Date.parse(b.date) : 0) - (a.date ? Date.parse(a.date) : 0));
  return items;
}

async function getPosts(cfg) {
  const cacheFile = path.join(ASSETS, "posts-cache.json");
  const feedUrl = process.env.BLOG_FEED_URL || cfg.blogUrl.replace(/\/$/, "") + "/feed.xml";
  try {
    const xml = await (await fetchWithTimeout(feedUrl)).text();
    const posts = parseFeed(xml, cfg.blogUrl);
    if (!posts.length) throw new Error("feed contained no posts");
    await writeIfChanged(cacheFile, JSON.stringify(posts, null, 2) + "\n");
    console.log("Blog: " + posts.length + " post(s) from " + feedUrl);
    return posts;
  } catch (err) {
    if (existsSync(cacheFile)) {
      console.warn("Blog: fetch failed (" + err.message + "); using cached posts.");
      return JSON.parse(await readFile(cacheFile, "utf8"));
    }
    throw err;
  }
}

async function getAvatar(cfg) {
  const cacheFile = path.join(ASSETS, "avatar.png");
  const url = process.env.AVATAR_URL || "https://github.com/" + cfg.username + ".png?size=240";
  try {
    const res = await fetchWithTimeout(url);
    const type = (res.headers.get("content-type") || "image/png").split(";")[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    if (!type.startsWith("image/") || buf.length < 100) throw new Error("unexpected avatar response");
    if (type === "image/png") await writeIfChanged(cacheFile, buf);
    console.log("Avatar: fetched " + buf.length + " bytes (" + type + ")");
    return { mime: type, b64: buf.toString("base64") };
  } catch (err) {
    if (existsSync(cacheFile)) {
      console.warn("Avatar: fetch failed (" + err.message + "); using cached avatar.");
      return { mime: "image/png", b64: (await readFile(cacheFile)).toString("base64") };
    }
    throw err;
  }
}

// ---------- SVG building blocks ----------
function svgOpen(w, h, extraDefs = "") {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '" fill="none" role="img">' +
    "<defs>" + extraDefs + "</defs>" +
    "<style>text{font-family:" + MONO + "}.d{font-family:" + DISPLAY + "}</style>"
  );
}

const n2 = (v) => Math.round(v * 100) / 100;
const idx = (n) => String(n).padStart(2, "0");

// Small orange registration "+" drawn fully inside the panel.
function tick(cx, cy, arm = 5) {
  return (
    '<path d="M' + n2(cx) + " " + n2(cy - arm) + "V" + n2(cy + arm) + "M" + n2(cx - arm) + " " + n2(cy) + "H" + n2(cx + arm) + '" stroke="' + C.accent + '" stroke-width="1"/>'
  );
}

// Section header text: "01 // PROFILE" with the index in safety orange.
function barLabel(num, title, x, baseline) {
  return (
    '<text x="' + x + '" y="' + n2(baseline) + '" font-size="11.5" letter-spacing="1.84" fill="' + C.bar + '"><tspan fill="' + C.accent + '">' + idx(num) + '</tspan> // ' + esc(title.toUpperCase()) + "</text>"
  );
}

// Full panel used by single-SVG sections (hero, projects, homelab).
function panel(W, H) {
  let s = '<rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 1) + '" fill="' + C.panel + '" stroke="' + C.border + '"/>';
  s += tick(TICK, TICK) + tick(W - TICK, TICK) + tick(TICK, H - TICK) + tick(W - TICK, H - TICK);
  return s;
}

function panelBar(num, title, W) {
  return (
    barLabel(num, title, 16, BAR_H / 2 + 4) +
    '<line x1="0" y1="' + (BAR_H + 0.5) + '" x2="' + W + '" y2="' + (BAR_H + 0.5) + '" stroke="' + C.border + '"/>'
  );
}

// ---------- hero ----------
function renderHero(cfg, avatar) {
  const W = FULL_W;
  const as = 112;
  const ax = 28;
  const tx = ax + as + 26;
  const right = W - 28;
  const avail = right - tx;

  // Bio: one line if it fits, otherwise wrap cleanly BEFORE a trailing "(...)".
  let bioSize = 15;
  const bio = String(cfg.bio || "");
  while (bioSize > 13 && monoWidth(bio, bioSize) > avail) bioSize -= 0.5;
  let bioLines = [bio];
  if (monoWidth(bio, bioSize) > avail) {
    const m = bio.match(/^(.*\S)\s+(\([^()]*\))$/);
    if (m && monoWidth(m[1], bioSize) <= avail && monoWidth(m[2], bioSize) <= avail) bioLines = [m[1], m[2]];
    else bioLines = wrapText(bio, avail, bioSize, monoWidth, 2);
  }

  const blockH = 12 + 8 + 52 + 12 + bioLines.length * 22;
  const bodyH = Math.max(as, blockH) + 52;
  const H = BAR_H + bodyH;
  const top = BAR_H + (bodyH - blockH) / 2;
  const ay = BAR_H + (bodyH - as) / 2;

  let s = svgOpen(W, H) + "<title>" + esc(cfg.name + " (@" + cfg.username + ")") + "</title>";
  s += panel(W, H);
  s += panelBar(1, "Profile", W);
  s += '<image href="data:' + avatar.mime + ";base64," + avatar.b64 + '" xlink:href="data:' + avatar.mime + ";base64," + avatar.b64 + '" x="' + ax + '" y="' + n2(ay) + '" width="' + as + '" height="' + as + '" preserveAspectRatio="xMidYMid slice"/>';
  s += '<rect x="' + (ax + 0.5) + '" y="' + n2(ay + 0.5) + '" width="' + (as - 1) + '" height="' + (as - 1) + '" stroke="' + C.border + '"/>';

  let y = top + 12; // tagline baseline
  s += '<text x="' + tx + '" y="' + n2(y) + '" font-size="12" letter-spacing="2.64" fill="' + C.accent + '">' + esc(String(cfg.tagline || "").toUpperCase()) + "</text>";
  y += 8 + 44; // name baseline
  s += '<text class="d" x="' + tx + '" y="' + n2(y) + '" font-size="52" font-weight="700" letter-spacing="-1.04" fill="' + C.white + '">' + esc(cfg.name) + "</text>";
  const nameW = displayWidth(cfg.name, 52, 700) - 1.04 * String(cfg.name).length;
  s += '<text x="' + n2(tx + nameW + 12) + '" y="' + n2(y - 2) + '" font-size="17" fill="' + C.dim + '">@' + esc(cfg.username) + "</text>";
  y += 12 + 15;
  for (const line of bioLines) {
    s += '<text x="' + tx + '" y="' + n2(y) + '" font-size="' + bioSize + '" fill="' + C.bio + '">' + esc(line) + "</text>";
    y += 22;
  }
  s += "</svg>\n";
  return s;
}

// ---------- blog card ----------
function renderBlog(cfg, posts, num, targetH) {
  const W = COL_W;
  const max = (cfg.blog && cfg.blog.maxPosts) || 3;
  const list = posts.slice(0, max);
  const host = new URL(cfg.blogUrl).hostname;
  let body = "";
  let H;

  if (list.length <= 1) {
    const p = list[0];
    const x = PAD;
    const top = BAR_H + 22;
    let inner = "";
    let contentBottom;
    if (p) {
      const date = p.date ? fmtDate(new Date(p.date)) : "";
      inner += '<text x="' + x + '" y="' + (top + 12) + '" font-size="12" letter-spacing="1.68" fill="' + C.accent + '">' + esc(date) + "</text>";
      const titleLines = wrapText(p.title, W - PAD * 2, 27, (t, sz) => displayWidth(t, sz, 700), 3);
      let y = top + 12 + 10 + 27;
      for (const line of titleLines) {
        inner += '<text class="d" x="' + x + '" y="' + n2(y) + '" font-size="27" font-weight="700" letter-spacing="-0.4" fill="' + C.white + '">' + esc(line) + "</text>";
        y += 30.5;
      }
      y -= 30.5;
      if (p.summary) {
        const sumLines = wrapText(p.summary, W - PAD * 2, 13.5, monoWidth, 5);
        y += 12 + 13.5;
        for (const line of sumLines) {
          inner += '<text x="' + x + '" y="' + n2(y) + '" font-size="13.5" fill="' + C.body + '">' + esc(line) + "</text>";
          y += 21.5;
        }
        y -= 21.5;
      }
      contentBottom = y;
    } else {
      inner += '<text x="' + x + '" y="' + (top + 16) + '" font-size="14" fill="' + C.dim + '">New posts will show up here soon.</text>';
      contentBottom = top + 16;
    }
    const needed = contentBottom + 18 + 13 + 24;
    H = Math.ceil(Math.max(targetH || 0, needed, 250));
    const fy = H - 24;
    body += inner;
    if (p) {
      body += '<text x="' + x + '" y="' + fy + '" font-size="12.5" fill="' + C.dim + '">' + esc(host) + "</text>";
      body += '<text x="' + (W - PAD) + '" y="' + fy + '" font-size="12.5" fill="' + C.accent + '" text-anchor="end">Read post ↗</text>';
    }
  } else {
    const rowH = 74;
    H = Math.ceil(Math.max(targetH || 0, BAR_H + 8 + list.length * rowH + 8));
    const extra = H - (BAR_H + 8 + list.length * rowH + 8);
    const rh = rowH + extra / list.length;
    list.forEach((p, i) => {
      const y0 = BAR_H + 8 + i * rh;
      if (i > 0) body += '<line x1="' + PAD + '" y1="' + n2(y0) + '" x2="' + (W - PAD) + '" y2="' + n2(y0) + '" stroke="' + C.border + '" stroke-dasharray="3 3"/>';
      const titleLines = wrapText(p.title, W - PAD * 2 - 22, 15, (t, sz) => displayWidth(t, sz, 700), 2);
      const date = p.date ? fmtDate(new Date(p.date)) : "";
      const blockH = titleLines.length * 20 + 18;
      let y = y0 + rh / 2 - blockH / 2 + 14;
      body += '<rect x="' + PAD + '" y="' + n2(y - 8.5) + '" width="6" height="6" fill="' + C.accent + '"/>';
      for (const line of titleLines) {
        body += '<text class="d" x="' + (PAD + 20) + '" y="' + n2(y) + '" font-size="15" font-weight="700" fill="' + C.white + '">' + esc(line) + "</text>";
        y += 20;
      }
      body += '<text x="' + (PAD + 20) + '" y="' + n2(y + 1) + '" font-size="12" fill="' + C.dim + '">' + esc(date + (date ? " · " : "") + host) + "</text>";
    });
  }

  let s = svgOpen(W, H) + "<title>Latest blog posts</title>";
  s += panel(W, H);
  s += panelBar(num, list.length > 1 ? "Latest Posts" : "Latest Post", W);
  s += body + "</svg>\n";
  return { svg: s, height: H };
}

// ---------- links column ----------
// The Links card is one outer panel, sliced into horizontal SVG strips so each
// link stays its own clickable image on GitHub:
//   links-header.svg  top edge + top corner ticks + "03 // LINKS" header strip
//   link-*.svg        left/right edges + one row each (bullet, label, detail ↗)
//   links-footer.svg  bottom edge + bottom corner ticks
// All strips share the same width, fill and edge lines so they join seamlessly.
function sideBorders(W, H) {
  return (
    '<line x1="0.5" y1="0" x2="0.5" y2="' + n2(H) + '" stroke="' + C.border + '"/>' +
    '<line x1="' + (W - 0.5) + '" y1="0" x2="' + (W - 0.5) + '" y2="' + n2(H) + '" stroke="' + C.border + '"/>'
  );
}

const LINK_TOP = BAR_H + 26; // header strip: bar + top padding of the body
const LINK_ROW = 47; // one link row
const LINK_BOTTOM = 26; // footer strip padding under the last row

function linksPieces(cfg, num, stretch = 0) {
  const W = COL_W;
  const links = cfg.links || [];
  const pieces = [];
  {
    const H = LINK_TOP;
    let s = svgOpen(W, H) + "<title>Links</title>";
    s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + C.panel + '"/>';
    s += '<path d="M0.5 ' + H + "V0.5H" + (W - 0.5) + "V" + H + '" stroke="' + C.border + '"/>';
    s += tick(TICK, TICK) + tick(W - TICK, TICK);
    s += panelBar(num, "Links", W);
    s += "</svg>\n";
    pieces.push({ file: "links-header.svg", svg: s, height: H });
  }
  const rowH = LINK_ROW + stretch;
  links.forEach((l, i) => {
    const H = rowH;
    const base = H / 2 + 5; // vertically centered in each row
    let s = svgOpen(W, H) + "<title>" + esc(l.label + (l.detail ? " (" + l.detail + ")" : "")) + "</title>";
    s += '<rect x="0" y="0" width="' + W + '" height="' + n2(H) + '" fill="' + C.panel + '"/>';
    s += sideBorders(W, H);
    // bullet in the spot where the Style 1 mockup had "A." / "B." / "C."
    s += '<text x="' + PAD + '" y="' + n2(base) + '" font-size="14" fill="' + C.accent + '">•</text>';
    s += '<text x="' + (PAD + 26) + '" y="' + n2(base) + '" font-size="14" font-weight="500" fill="' + C.white + '">' + esc(l.label) + "</text>";
    if (l.detail) {
      s += '<text x="' + (W - PAD) + '" y="' + n2(base) + '" font-size="14" fill="' + C.body + '" text-anchor="end">' + esc(l.detail) + ' <tspan fill="' + C.accent + '">↗</tspan></text>';
    } else {
      s += '<text x="' + (W - PAD) + '" y="' + n2(base) + '" font-size="14" fill="' + C.accent + '" text-anchor="end">↗</text>';
    }
    if (i < links.length - 1) {
      s += '<line x1="' + PAD + '" y1="' + n2(H - 0.5) + '" x2="' + (W - PAD) + '" y2="' + n2(H - 0.5) + '" stroke="' + C.border + '" stroke-dasharray="3 3"/>';
    }
    s += "</svg>\n";
    const key = l.icon || "item";
    const dup = links.filter((o, j) => j < i && (o.icon || "item") === key).length;
    pieces.push({ file: "link-" + key + (dup ? "-" + i : "") + ".svg", svg: s, height: H, href: l.url, alt: l.label + (l.detail ? " · " + l.detail : "") });
  });
  {
    const H = LINK_BOTTOM;
    let s = svgOpen(W, H) + "<title>Links</title>";
    s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + C.panel + '"/>';
    s += '<path d="M0.5 0V' + (H - 0.5) + "H" + (W - 0.5) + 'V0" stroke="' + C.border + '"/>';
    s += tick(TICK, H - TICK) + tick(W - TICK, H - TICK);
    s += "</svg>\n";
    pieces.push({ file: "links-footer.svg", svg: s, height: H });
  }
  return pieces;
}

function linksColumnHeight(pieces) {
  return pieces.reduce((a, p) => a + p.height, 0);
}

// ---------- optional sections (enabled from profile.config.json) ----------
function renderProjects(projects, num, width = FULL_W, minH = 0) {
  const W = width;
  const cols = W > 600 && projects.length > 1 ? 2 : 1;
  const rows = Math.ceil(projects.length / cols);
  const rowH = 84;
  const H = Math.max(minH, BAR_H + 18 + rows * rowH + 6);
  let s = svgOpen(W, H) + "<title>Featured projects</title>" + panel(W, H) + panelBar(num, "Projects", W);
  const colW = (W - PAD * 2) / cols;
  projects.forEach((p, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const x = PAD + c * colW;
    const y = BAR_H + 18 + r * rowH;
    if (r > 0) s += '<line x1="' + x + '" y1="' + y + '" x2="' + n2(x + colW - (cols > 1 ? 20 : 0)) + '" y2="' + y + '" stroke="' + C.border + '" stroke-dasharray="3 3"/>';
    s += '<text x="' + x + '" y="' + (y + 20) + '" font-size="12" fill="' + C.accent + '">[' + idx(i + 1) + "]</text>";
    const name = p.repo || p.name || "";
    s += '<text class="d" x="' + (x + 40) + '" y="' + (y + 21) + '" font-size="17" font-weight="700" fill="' + C.white + '">' + esc(name) + "</text>";
    const descLines = wrapText(p.description || "", colW - 40 - (cols > 1 ? 20 : 0), 13, monoWidth, 2);
    descLines.forEach((line, k) => {
      s += '<text x="' + (x + 40) + '" y="' + (y + 44 + k * 19) + '" font-size="13" fill="' + C.body + '">' + esc(line) + "</text>";
    });
  });
  s += "</svg>\n";
  return s;
}

function renderHomelab(homelab, num, width = FULL_W, minH = 0) {
  const W = width;
  const items = Array.isArray(homelab) ? homelab : homelab.items || [];
  const title = (!Array.isArray(homelab) && homelab.title) || "Homelab";
  const lines = Math.ceil(items.length / 3) || 1;
  const H = Math.max(minH, BAR_H + 22 + lines * 42 + 16);
  let s = svgOpen(W, H) + "<title>" + esc(title) + "</title>" + panel(W, H) + panelBar(num, title, W);
  let x = PAD, y = BAR_H + 22;
  items.forEach((it) => {
    const text = typeof it === "string" ? it : [it.label, it.value].filter(Boolean).join(": ");
    const bw = monoWidth(text, 13) + 34;
    if (x + bw > W - PAD) { x = PAD; y += 42; }
    s += '<rect x="' + (x + 0.5) + '" y="' + (y + 0.5) + '" width="' + n2(bw - 1) + '" height="31" fill="' + C.panel + '" stroke="' + C.border + '"/>';
    s += '<rect x="' + (x + 11) + '" y="' + (y + 13) + '" width="6" height="6" fill="' + C.accent + '"/>';
    s += '<text x="' + (x + 25) + '" y="' + (y + 21) + '" font-size="13" fill="' + C.text + '">' + esc(text) + "</text>";
    x += bw + 10;
  });
  const realH = Math.max(minH, y + 32 + 20);
  s = s.replace('height="' + H + '" viewBox="0 0 ' + W + " " + H + '"', 'height="' + realH + '" viewBox="0 0 ' + W + " " + realH + '"');
  s = s.replace(panel(W, H), panel(W, realH));
  s += "</svg>\n";
  return s;
}

// ---------- README ----------
function buildReadme(cfg, { pieces, hasProjects, hasHomelab, posts }) {
  const L = [];
  L.push("<!-- Generated by scripts/generate.mjs. Edit profile.config.json instead of this file. -->");
  L.push('<p align="center">');
  L.push('  <img src="assets/hero.svg" width="100%" alt="' + esc(cfg.name + " · " + cfg.tagline) + '">');
  L.push("</p>");
  L.push("");
  if (hasProjects || hasHomelab) {
    if (hasProjects && hasHomelab) {
      L.push("<p>");
      L.push('  <img align="left" src="assets/projects.svg" width="47%" alt="Featured projects"><img align="right" src="assets/homelab.svg" width="47%" alt="Homelab">');
      L.push('  <br clear="all">');
      L.push("</p>");
    } else if (hasProjects) {
      L.push('<p align="center"><img src="assets/projects.svg" width="100%" alt="Featured projects"></p>');
    } else {
      L.push('<p align="center"><img src="assets/homelab.svg" width="100%" alt="Homelab"></p>');
    }
    L.push("");
  }
  // Two-column row without a table: the blog card floats left, and the Links
  // strips stack beside it on the right. The strips float right (align=right),
  // which avoids the baseline gaps that inline images get from GitHub's
  // line-height: 1.5 in standards mode. They are written on one line with no
  // whitespace or <br> between them, and use 47% width so the float's 20px
  // padding still lets them sit beside the blog card. Together the strips form
  // one seamless outer panel. Each link strip is wrapped in its own <a>, so
  // every link is clickable on GitHub.
  const blogHref = posts.length === 1 ? posts[0].url : cfg.blogUrl.replace(/\/$/, "") + "/blog";
  const head = pieces.find((p) => p.file === "links-header.svg");
  const foot = pieces.find((p) => p.file === "links-footer.svg");
  let row = '  <a href="' + esc(blogHref) + '"><img align="left" src="assets/blog.svg" width="47%" alt="Latest blog posts"></a>';
  row += '<img align="right" src="assets/' + head.file + '" width="47%" alt="Links">';
  for (const p of pieces.filter((p) => p.href)) {
    row += '<a href="' + esc(p.href) + '"><img align="right" src="assets/' + p.file + '" width="47%" alt="' + esc(p.alt) + '"></a>';
  }
  row += '<img align="right" src="assets/' + foot.file + '" width="47%" alt="">';
  L.push("<p>");
  L.push(row);
  L.push('  <br clear="all">');
  L.push("</p>");
  L.push("");
  return L.join("\n");
}

// ---------- main ----------
async function main() {
  const cfg = await loadConfig();
  await mkdir(ASSETS, { recursive: true });

  const [posts, avatar] = await Promise.all([getPosts(cfg), getAvatar(cfg)]);

  const projects = Array.isArray(cfg.projects) ? cfg.projects : [];
  const hasProjects = projects.length > 0;
  const homelab = cfg.homelab;
  const hasHomelab = !!homelab && (Array.isArray(homelab) ? homelab.length > 0 : (homelab.items || []).length > 0);

  // Section numbers follow the order on the page; optional sections slot in when enabled.
  let n = 1;
  const heroNum = n++;
  const projectsNum = hasProjects ? n++ : 0;
  const homelabNum = hasHomelab ? n++ : 0;
  const blogNum = n++;
  const linksNum = n++;

  const outputs = new Map();
  outputs.set("hero.svg", renderHero(cfg, avatar));

  // Size both columns from their natural heights, then stretch the link rows so
  // the two cards end flush. Heights are whole pixels to avoid seams.
  const blogNatural = renderBlog(cfg, posts, blogNum, 0).height;
  let pieces = linksPieces(cfg, linksNum);
  const linksNatural = linksColumnHeight(pieces);
  const target = Math.max(blogNatural, linksNatural);
  const nLinks = pieces.filter((p) => p.href).length || 1;
  if (target > linksNatural) pieces = linksPieces(cfg, linksNum, (target - linksNatural) / nLinks);
  // keep strip heights integral and make the sum exact
  {
    const rows = pieces.filter((p) => p.href);
    const fixed = linksColumnHeight(pieces.filter((p) => !p.href));
    const each = Math.floor((target - fixed) / nLinks);
    let rest = target - fixed - each * nLinks;
    for (const p of rows) {
      const h = each + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      p.svg = p.svg
        .replace(/height="[^"]+" viewBox="0 0 (\d+) [^"]+"/, 'height="' + h + '" viewBox="0 0 $1 ' + h + '"')
        .replace(/(<rect x="0" y="0" width="\d+" height=")[^"]+/, "$1" + h)
        .replace(/(<line x1="0.5" y1="0" x2="0.5" y2=")[^"]+/, "$1" + h)
        .replace(new RegExp('(<line x1="' + (COL_W - 0.5) + '" y1="0" x2="' + (COL_W - 0.5) + '" y2=")[^"]+'), "$1" + h);
      p.height = h;
    }
  }
  const blog = renderBlog(cfg, posts, blogNum, Math.round(linksColumnHeight(pieces)));
  for (const p of pieces) outputs.set(p.file, p.svg);
  outputs.set("blog.svg", blog.svg);
  console.log("Layout: blog card " + blog.height + "px, links column " + Math.round(linksColumnHeight(pieces)) + "px");

  if (hasProjects && hasHomelab) {
    // Side by side: give both panels the same height so they end flush.
    const svgH = (svg) => Number(svg.match(/<svg[^>]*\sheight="([\d.]+)"/)[1]);
    const ph = svgH(renderProjects(projects, projectsNum, COL_W));
    const hh = svgH(renderHomelab(homelab, homelabNum, COL_W));
    const mh = Math.max(ph, hh);
    outputs.set("projects.svg", renderProjects(projects, projectsNum, COL_W, mh));
    outputs.set("homelab.svg", renderHomelab(homelab, homelabNum, COL_W, mh));
  } else {
    if (hasProjects) outputs.set("projects.svg", renderProjects(projects, projectsNum, FULL_W));
    if (hasHomelab) outputs.set("homelab.svg", renderHomelab(homelab, homelabNum, FULL_W));
  }

  let changed = 0;
  for (const [file, content] of outputs) {
    if (await writeIfChanged(path.join(ASSETS, file), content)) changed++;
  }
  const keep = new Set([...outputs.keys()]);
  for (const f of await readdir(ASSETS)) {
    if (f.endsWith(".svg") && !keep.has(f)) {
      await unlink(path.join(ASSETS, f));
      changed++;
      console.log("Removed stale assets/" + f);
    }
  }
  const readme = buildReadme(cfg, { pieces, hasProjects, hasHomelab, posts });
  if (await writeIfChanged(path.join(ROOT, "README.md"), readme)) changed++;
  console.log("Done: " + outputs.size + " SVG assets, " + changed + " file(s) updated.");
}

main().catch((err) => {
  console.error("generate failed:", err.message);
  process.exit(1);
});
