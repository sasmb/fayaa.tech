// Checks the built site (run `npm run build` first): every page is crawlable and complete.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const dist = new URL("../dist/", import.meta.url).pathname;

function htmlFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "_astro" ? [] : htmlFiles(full);
    return name.endsWith(".html") ? [full] : [];
  });
}

const pages = existsSync(dist) ? htmlFiles(dist).filter((f) => !f.endsWith("404.html")) : [];

test("site was built", () => assert.ok(pages.length >= 10, "run npm run build first"));

for (const file of pages) {
  const html = readFileSync(file, "utf8");
  const name = file.slice(dist.length);
  test(`${name}: SEO basics`, () => {
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
    assert.ok(title.length >= 15 && title.length <= 90, `title length ${title.length}: ${title}`);
    const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? "";
    assert.ok(desc.length >= 70 && desc.length <= 175, `description length ${desc.length}`);
    assert.match(html, /<link rel="canonical" href="https:\/\/fayaa\.tech[^"]*">/);
    assert.match(html, /<meta property="og:image" content="https:\/\//);
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, "exactly one h1");
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(ld, "has JSON-LD");
    const graph = JSON.parse(ld)["@graph"];
    assert.ok(graph.some((n) => n["@type"] === "Organization"));
  });
}

test("sitemap lists every page", () => {
  const sitemap = readFileSync(join(dist, "sitemap-0.xml"), "utf8");
  for (const file of pages) {
    const path = file.slice(dist.length).replace(/(index)?\.html$/, "");
    assert.ok(sitemap.includes(`<loc>https://fayaa.tech/${path}</loc>`), `sitemap missing /${path}`);
  }
});

test("robots.txt welcomes AI search crawlers", () => {
  const robots = readFileSync(join(dist, "robots.txt"), "utf8");
  for (const bot of ["OAI-SearchBot", "PerplexityBot", "ClaudeBot", "Google-Extended"]) {
    assert.match(robots, new RegExp(`User-agent: ${bot}\\nAllow: /`));
  }
  assert.doesNotMatch(robots, /Disallow: \/\s*$/m);
});

test("llms.txt and llms-full.txt are published with the right free credits", () => {
  const llms = readFileSync(join(dist, "llms.txt"), "utf8");
  const full = readFileSync(join(dist, "llms-full.txt"), "utf8");
  assert.match(llms, /llms-full\.txt/);
  assert.match(llms, /30 free credits/);
  assert.match(full, /### What is an AI dance video generator\?/);
  assert.ok(full.split(/\s+/).length > 1500, "llms-full.txt carries the full answers");
});

test("sitemap lastmod is real, not the build time", () => {
  const sitemap = readFileSync(join(dist, "sitemap-0.xml"), "utf8");
  const today = new Date().toISOString().slice(0, 10);
  const stamps = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
  assert.ok(stamps.every((s) => s.endsWith("T00:00:00.000Z")), `lastmod looks like a build time: ${stamps}`);
  assert.doesNotMatch(sitemap, /<url><loc>https:\/\/fayaa\.tech\/<\/loc><lastmod>/, `homepage should not claim ${today}`);
});

test("landing pages lead with a quotable answer", () => {
  for (const file of pages.filter((f) => /\/dist\/ai-[a-z-]+\.html$/.test(f))) {
    const html = readFileSync(file, "utf8");
    assert.match(html, /id="answer-title"/, `${file} has no answer block`);
  }
});
