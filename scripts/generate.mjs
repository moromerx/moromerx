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
  panel: "#000000",
  border: "#2a2a2a", // internal dividers
  outline: "#ff5500", // outer box outline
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
const HALF_W = FULL_W / 2; // each cell of the joined bottom row
const BAR_H = 34; // section header strip height
const PAD = 24; // inner horizontal padding of the lower cards
const TICK = 9; // corner tick inset from the panel edge
const SHOW_TICKS = false; // orange + ticks clash with the orange outer outline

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
  if (!SHOW_TICKS) return "";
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
  let s = '<rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 1) + '" fill="' + C.panel + '" stroke="' + C.outline + '"/>';
  s += tick(TICK, TICK) + tick(W - TICK, TICK) + tick(TICK, H - TICK) + tick(W - TICK, H - TICK);
  return s;
}

function panelBar(num, title, W) {
  return (
    barLabel(num, title, 16, BAR_H / 2 + 4) +
    '<line x1="1" y1="' + (BAR_H + 0.5) + '" x2="' + (W - 1) + '" y2="' + (BAR_H + 0.5) + '" stroke="' + C.border + '"/>'
  );
}

// ---------- hero (profile) ----------
// The profile card is sliced so the link icons in the top-right header bar can
// each be their own clickable image on GitHub:
//   hero-header.svg     left part of the "01 // PROFILE" header bar
//   icon-<name>.svg     one header-bar tile per link icon (Blog, Medium, LinkedIn)
//   hero-body.svg       the profile body under the header bar
// Slices share fills and edge lines so they join into one seamless panel.
const ICON_W = 48; // width of one icon tile in the header bar

// 1px filled edge strips (instead of strokes) so edges stay crisp and never double up.
const CORNER_R = 6; // outer corner radius of the unified block, like GitHub's 6px cards

// Fill + 1px outer border for a tile that owns one outer corner of the joined block.
// corner: "tl" | "tr" | "bl" | "br". The area outside the rounded arc stays transparent.
// edges are the straight outer edges this tile draws (same meaning as edges()).
function roundedCorner(W, H, corner, { top = false, bottom = false, left = false, right = false } = {}) {
  const R = CORNER_R;
  const r = R - 0.5; // stroke is centered on the path, so its outer edge lands on radius R
  let fill, stroke;
  if (corner === "tl") {
    fill = "M" + R + " 0H" + W + "V" + H + "H0V" + R + "A" + R + " " + R + " 0 0 1 " + R + " 0Z";
    stroke = "M0.5 " + H + "V" + R + "A" + r + " " + r + " 0 0 1 " + R + " 0.5H" + W;
  } else if (corner === "tr") {
    fill = "M0 0H" + (W - R) + "A" + R + " " + R + " 0 0 1 " + W + " " + R + "V" + H + "H0Z";
    stroke = "M0 0.5H" + (W - R) + "A" + r + " " + r + " 0 0 1 " + (W - 0.5) + " " + R + "V" + H;
  } else if (corner === "bl") {
    fill = "M0 0H" + W + "V" + H + "H" + R + "A" + R + " " + R + " 0 0 1 0 " + (H - R) + "Z";
    stroke = "M0.5 0V" + (H - R) + "A" + r + " " + r + " 0 0 0 " + R + " " + (H - 0.5) + "H" + W;
  } else {
    fill = "M0 0H" + W + "V" + (H - R) + "A" + R + " " + R + " 0 0 1 " + (W - R) + " " + H + "H0Z";
    stroke = "M" + (W - 0.5) + " 0V" + (H - R) + "A" + r + " " + r + " 0 0 1 " + (W - R) + " " + (H - 0.5) + "H0";
  }
  return '<path d="' + fill + '" fill="' + C.panel + '"/><path d="' + stroke + '" fill="none" stroke="' + C.outline + '" stroke-width="1"/>';
}

function edges(W, H, { top = false, bottom = false, left = false, right = false, bottomColor = C.outline } = {}) {
  let s = "";
  if (top) s += '<rect x="0" y="0" width="' + W + '" height="1" fill="' + C.outline + '"/>';
  if (bottom) s += '<rect x="0" y="' + (H - 1) + '" width="' + W + '" height="1" fill="' + bottomColor + '"/>';
  if (left) s += '<rect x="0" y="0" width="1" height="' + H + '" fill="' + C.outline + '"/>';
  if (right) s += '<rect x="' + (W - 1) + '" y="0" width="1" height="' + H + '" fill="' + C.outline + '"/>';
  return s;
}

// Simple monochrome glyphs, drawn in an 18x18 box at (ox, oy).
function iconGlyph(name, ox, oy) {
  const fg = C.text;
  const g = (inner) => '<g transform="translate(' + n2(ox) + " " + n2(oy) + ')">' + inner + "</g>";
  if (name === "blog") {
    // minimal globe: outline, equator and one meridian, same footprint as the other icons
    return g(
      '<circle cx="9" cy="9" r="7.6" stroke="' + fg + '" stroke-width="1.4"/>' +
      '<ellipse cx="9" cy="9" rx="3.3" ry="7.6" stroke="' + fg + '" stroke-width="1.2"/>' +
      '<line x1="1.4" y1="9" x2="16.6" y2="9" stroke="' + fg + '" stroke-width="1.2"/>'
    );
  }
  if (name === "medium") {
    return g(
      '<ellipse cx="5.2" cy="9" rx="5" ry="5.6" fill="' + fg + '"/>' +
      '<ellipse cx="12.9" cy="9" rx="2.2" ry="5.2" fill="' + fg + '"/>' +
      '<ellipse cx="17" cy="9" rx="0.9" ry="4.8" fill="' + fg + '"/>'
    );
  }
  if (name === "linkedin") {
    return g(
      '<rect x="0.8" y="0.8" width="16.4" height="16.4" rx="2.4" fill="' + fg + '"/>' +
      '<circle cx="4.6" cy="4.7" r="1.35" fill="' + C.panel + '"/>' +
      '<rect x="3.4" y="7.2" width="2.4" height="7.2" fill="' + C.panel + '"/>' +
      '<path d="M7.6 7.2H10V8.3C10.5 7.5 11.4 7 12.6 7C14.6 7 15.4 8.2 15.4 10.3V14.4H13V10.8C13 9.7 12.6 9.1 11.7 9.1C10.7 9.1 10 9.8 10 11V14.4H7.6Z" fill="' + C.panel + '"/>'
    );
  }
  return g('<circle cx="9" cy="9" r="6" stroke="' + fg + '" stroke-width="1.4"/>');
}

function renderHero(cfg, avatar, links) {
  const W = FULL_W;
  const as = 112;
  const ax = 28;
  const tx = ax + as + 26;
  const right = W - 28;
  const avail = right - tx;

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

  const icons = links || [];
  const headLeftW = W - ICON_W * icons.length;
  const pieces = [];

  // Header bar, left part: top + left outer edges, label, subtle divider underneath.
  {
    const w = headLeftW, h = BAR_H;
    let s = svgOpen(w, h) + "<title>" + esc(cfg.name + " (@" + cfg.username + ")") + "</title>";
    s += roundedCorner(w, h, "tl");
    s += barLabel(1, "Profile", 16, BAR_H / 2 + 4);
    s += '<rect x="1" y="' + (BAR_H - 1) + '" width="' + (w - 1) + '" height="1" fill="' + C.border + '"/>';
    s += "</svg>\n";
    pieces.push({ file: "hero-header.svg", svg: s, width: w, alt: cfg.name + " · " + cfg.tagline });
  }
  // Header bar, icon tiles.
  icons.forEach((l, i) => {
    const w = ICON_W, h = BAR_H;
    const last = i === icons.length - 1;
    let s = svgOpen(w, h) + "<title>" + esc(l.label) + "</title>";
    if (last) s += roundedCorner(w, h, "tr");
    else {
      s += '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="' + C.panel + '"/>';
      s += edges(w, h, { top: true });
    }
    s += '<rect x="0" y="' + (BAR_H - 1) + '" width="' + (last ? w - 1 : w) + '" height="1" fill="' + C.border + '"/>';
    s += iconGlyph(l.icon, (w - 18) / 2 - (last ? 0.5 : 0), (BAR_H - 1 - 18) / 2);
    s += "</svg>\n";
    pieces.push({ file: "icon-" + (l.icon || "link" + i) + ".svg", svg: s, width: w, href: l.url, alt: l.label });
  });
  // Body: left + right outer edges; bottom edge is the shared divider above the lower row.
  {
    const w = W, h = bodyH;
    let s = svgOpen(w, h) + "<title>" + esc(cfg.name + " (@" + cfg.username + ")") + "</title>";
    s += '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="' + C.panel + '"/>';
    s += edges(w, h, { left: true, right: true, bottom: true });
    const shift = -BAR_H; // body coordinates are the old full-card coordinates minus the header bar
    s += '<image href="data:' + avatar.mime + ";base64," + avatar.b64 + '" xlink:href="data:' + avatar.mime + ";base64," + avatar.b64 + '" x="' + ax + '" y="' + n2(ay + shift) + '" width="' + as + '" height="' + as + '" preserveAspectRatio="xMidYMid slice"/>';
    s += '<rect x="' + (ax + 0.5) + '" y="' + n2(ay + shift + 0.5) + '" width="' + (as - 1) + '" height="' + (as - 1) + '" stroke="' + C.border + '"/>';

    let y = top + 12 + shift; // tagline baseline
    s += '<text x="' + tx + '" y="' + n2(y) + '" font-size="12" letter-spacing="2.64" fill="' + C.accent + '">' + esc(String(cfg.tagline || "").toUpperCase()) + "</text>";
    y += 8 + 44; // name baseline
    s += '<text class="d" x="' + tx + '" y="' + n2(y) + '" font-size="52" font-weight="700" letter-spacing="-1.04" fill="' + C.white + '">' + esc(cfg.name) + "</text>";
    y += 12 + 15;
    for (const line of bioLines) {
      s += '<text x="' + tx + '" y="' + n2(y) + '" font-size="' + bioSize + '" fill="' + C.bio + '">' + esc(line) + "</text>";
      y += 22;
    }
    s += "</svg>\n";
    pieces.push({ file: "hero-body.svg", svg: s, width: w, alt: cfg.name + " · " + cfg.tagline });
  }
  return { pieces, height: H, bodyH };
}

// ---------- blog card ----------
function renderBlog(cfg, posts, num, targetH, width = COL_W) {
  const W = width;
  const max = (cfg.blog && cfg.blog.maxPosts) || 3;
  const list = posts.slice(0, max);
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
      if (date) body += '<text x="' + (PAD + 20) + '" y="' + n2(y + 1) + '" font-size="12" fill="' + C.dim + '">' + esc(date) + "</text>";
    });
  }

  let s = svgOpen(W, H) + "<title>Latest blog posts</title>";
  // Bottom-left cell of the joined block: left + bottom outer edges, right edge is the
  // shared divider with the homelab cell. The top edge is drawn by the profile body.
  s += roundedCorner(W, H, "bl");
  s += edges(W, H, { right: true });
  s += barLabel(num, "Latest Posts", 16, BAR_H / 2 + 4);
  s += '<rect x="1" y="' + (BAR_H - 1) + '" width="' + (W - 2) + '" height="1" fill="' + C.border + '"/>';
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
    '<line x1="0.5" y1="0" x2="0.5" y2="' + n2(H) + '" stroke="' + C.outline + '"/>' +
    '<line x1="' + (W - 0.5) + '" y1="0" x2="' + (W - 0.5) + '" y2="' + n2(H) + '" stroke="' + C.outline + '"/>'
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
    s += '<path d="M0.5 ' + H + "V0.5H" + (W - 0.5) + "V" + H + '" stroke="' + C.outline + '"/>';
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
    s += '<path d="M0.5 0V' + (H - 0.5) + "H" + (W - 0.5) + 'V0" stroke="' + C.outline + '"/>';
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

// Bracken Homelab cell: first-person blurb, a small architecture thumbnail and the CTA.
// layout "below": text on top, thumbnail centered under it.
// layout "beside": text on the left, thumbnail on the right.
function renderHomelab(homelab, num, width = FULL_W, minH = 0, thumb = null, layout = "below") {
  const W = width;
  const obj = !Array.isArray(homelab) && homelab ? homelab : {};
  const title = obj.title || "Homelab";
  const url = obj.url || "";
  const desc = String(obj.description || "").trim();
  // "Check it out:" sits inline at the end of the paragraph, right above the thumbnail.
  const cue = String(obj.cta || "").trim();
  const size = 13.5;
  const lineH = 21.5;
  const top = BAR_H + 24;

  // Wrap the paragraph plus the cue as one run of words, remembering which words are the cue.
  const words = desc.split(/\s+/).filter(Boolean).map((w) => ({ w, cue: false }));
  for (const w of cue.split(/\s+/).filter(Boolean)) words.push({ w, cue: true });
  const lines = [];
  let cur = [];
  const widthOf = (arr) => monoWidth(arr.map((x) => x.w).join(" "), size);
  for (const word of words) {
    const next = [...cur, word];
    if (!cur.length || widthOf(next) <= W - PAD * 2) cur = next;
    else {
      lines.push(cur);
      cur = [word];
    }
  }
  if (cur.length) lines.push(cur);
  const textBottom = lines.length ? top + size + (lines.length - 1) * lineH : BAR_H;

  const aspect = thumb ? thumb.width / thumb.height : 1;
  let img = null;
  let H;
  if (thumb) {
    const imgW = W - PAD * 2 - 56;
    img = { w: imgW, h: imgW / aspect, x: (W - imgW) / 2 };
    H = Math.ceil(Math.max(minH, textBottom + 14 + img.h + 22));
  } else {
    H = Math.ceil(Math.max(minH, textBottom + 24));
  }

  let s = svgOpen(W, H) + "<title>" + esc(title) + "</title>";
  if (W < FULL_W) {
    // Bottom-right cell of the joined block: right + bottom outer edges only.
    s += roundedCorner(W, H, "br");
  } else {
    s += '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + C.panel + '"/>';
    s += edges(W, H, { top: true, left: true, right: true, bottom: true });
  }
  s += barLabel(num, title, 16, BAR_H / 2 + 4);
  s += '<rect x="0" y="' + (BAR_H - 1) + '" width="' + (W - 1) + '" height="1" fill="' + C.border + '"/>';
  lines.forEach((line, i) => {
    const y = n2(top + size + i * lineH);
    // group consecutive words by color so the cue can be orange inside the paragraph
    let inner = "";
    let run = [];
    let runCue = null;
    const flush = () => {
      if (!run.length) return;
      const txt = esc(run.join(" "));
      inner += runCue ? '<tspan fill="' + C.accent + '">' + txt + "</tspan>" : txt;
      run = [];
    };
    line.forEach((word) => {
      if (runCue !== null && word.cue !== runCue) {
        flush();
        inner += " ";
      }
      runCue = word.cue;
      run.push(word.w);
    });
    flush();
    s += '<text x="' + PAD + '" y="' + y + '" font-size="' + size + '" fill="' + C.body + '">' + inner + "</text>";
  });
  if (img && thumb) {
    const areaTop = textBottom + 14;
    const areaBottom = H - 22;
    const iy = areaTop + Math.max(0, (areaBottom - areaTop - img.h) / 2);
    const data = "data:" + thumb.mime + ";base64," + thumb.b64;
    const clip = "hlthumb";
    s = s.replace("<defs>", '<defs><clipPath id="' + clip + '"><rect x="' + n2(img.x) + '" y="' + n2(iy) + '" width="' + n2(img.w) + '" height="' + n2(img.h) + '" rx="3"/></clipPath>');
    s += '<image href="' + data + '" xlink:href="' + data + '" x="' + n2(img.x) + '" y="' + n2(iy) + '" width="' + n2(img.w) + '" height="' + n2(img.h) + '" preserveAspectRatio="xMidYMid meet" clip-path="url(#' + clip + ')"/>';
    s += '<rect x="' + n2(img.x + 0.5) + '" y="' + n2(iy + 0.5) + '" width="' + n2(img.w - 1) + '" height="' + n2(img.h - 1) + '" rx="3" fill="none" stroke="' + C.border + '"/>';
  }
  s += "</svg>\n";
  return s;
}

async function getHomelabThumb(homelab) {
  const obj = !Array.isArray(homelab) && homelab ? homelab : {};
  const rel = obj.image || "assets/homelab-diagram.png";
  const file = path.join(ROOT, rel);
  if (!existsSync(file)) {
    console.warn("Homelab thumbnail: " + rel + " not found; drawing the card without it.");
    return null;
  }
  const buf = await readFile(file);
  // PNG header: width/height at bytes 16..24
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { mime: "image/png", b64: buf.toString("base64"), width, height };
}

// ---------- README ----------
// Everything sits in ONE <div> with the tiles written back to back (no whitespace
// or newlines between them). Each <img> uses align="top", which GitHub keeps, so
// rows wrap with zero baseline gap and the slices form one seamless black block
// with an orange outline. Links inside an SVG are not clickable on GitHub, so each
// icon tile and each bottom cell is its own <a><img></a>.
function buildReadme(cfg, { heroPieces, posts, hasHomelab }) {
  const pct = (w) => (Math.round((w / FULL_W) * 1000000) / 10000).toFixed(4).replace(/\.?0+$/, "") + "%";
  const tile = (file, w, alt, href) => {
    const img = '<img align="top" src="assets/' + file + '" width="' + pct(w) + '" alt="' + esc(alt) + '">';
    return href ? '<a href="' + esc(href) + '">' + img + "</a>" : img;
  };
  const blogHref = cfg.blogUrl.replace(/\/$/, "") + "/blog";
  const hl = cfg.homelab || {};
  const hlUrl = (!Array.isArray(hl) && hl.url) || "";
  const head = heroPieces.filter((p) => p.file !== "hero-body.svg");
  const body = heroPieces.find((p) => p.file === "hero-body.svg");
  let row = "";
  for (const p of head) row += tile(p.file, p.width, p.alt, p.href);
  row += tile(body.file, body.width, body.alt);
  row += tile("blog.svg", HALF_W, "Latest blog posts", blogHref);
  if (hasHomelab) row += tile("homelab.svg", HALF_W, hl.title || "Bracken Homelab", hlUrl);
  return "<!-- Generated by scripts/generate.mjs. Edit profile.config.json instead of this file. -->\n<div>" + row + "</div>\n";
}

// ---------- main ----------
async function main() {
  const cfg = await loadConfig();
  await mkdir(ASSETS, { recursive: true });

  const [posts, avatar] = await Promise.all([getPosts(cfg), getAvatar(cfg)]);
  const thumb = await getHomelabThumb(cfg.homelab);
  const hlLayout = process.env.HOMELAB_LAYOUT || "below";

  const homelab = cfg.homelab;
  const hasHomelab = !!homelab && (Array.isArray(homelab) ? homelab.length > 0 : (homelab.items || []).length > 0 || !!homelab.description);
  // Link icons in the profile header bar: Blog, Medium, LinkedIn (the Homelab link lives in the bottom-right cell).
  const iconLinks = (cfg.links || []).filter((l) => ["blog", "medium", "linkedin"].includes(l.icon));

  const outputs = new Map();
  const hero = renderHero(cfg, avatar, iconLinks);
  for (const p of hero.pieces) outputs.set(p.file, p.svg);

  // Bottom row: 02 // LATEST POSTS | 03 // BRACKEN HOMELAB, same height so they end flush.
  const blogNum = 2;
  const homelabNum = 3;
  const svgH = (svg) => Number(svg.match(/<svg[^>]*\sheight="([\d.]+)"/)[1]);
  let target = 0;
  if (hasHomelab) {
    target = Math.max(renderBlog(cfg, posts, blogNum, 0, HALF_W).height, svgH(renderHomelab(homelab, homelabNum, HALF_W, 0, thumb, hlLayout)));
  }
  const blog = renderBlog(cfg, posts, blogNum, target, HALF_W);
  outputs.set("blog.svg", blog.svg);
  if (hasHomelab) outputs.set("homelab.svg", renderHomelab(homelab, homelabNum, HALF_W, blog.height, thumb, hlLayout));
  console.log("Layout: bottom cells " + blog.height + "px" + (hasHomelab ? ", homelab " + svgH(outputs.get("homelab.svg")) + "px" : ""));

  let changed = 0;
  for (const [file, content] of outputs) {
    if (await writeIfChanged(path.join(ASSETS, file), content)) changed++;
  }
  const keep = new Set([...outputs.keys(), "avatar.png"]);
  for (const f of await readdir(ASSETS)) {
    if (f.endsWith(".svg") && !keep.has(f)) {
      await unlink(path.join(ASSETS, f));
      changed++;
      console.log("Removed stale assets/" + f);
    }
  }
  const readme = buildReadme(cfg, { heroPieces: hero.pieces, posts, hasHomelab });
  if (await writeIfChanged(path.join(ROOT, "README.md"), readme)) changed++;
  console.log("Done: " + outputs.size + " SVG assets, " + changed + " file(s) updated.");
}

main().catch((err) => {
  console.error("generate failed:", err.message);
  process.exit(1);
});
