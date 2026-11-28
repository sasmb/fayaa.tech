// @ts-check
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

const SITE_URL = process.env.PUBLIC_SITE_URL ?? "https://fayaa.tech";

// Real last-modified dates for blog posts, from their frontmatter. Other pages
// get no <lastmod>: the site rebuilds every night, and stamping every URL with
// the build time teaches Google to ignore our lastmod values altogether.
const blogDir = new URL("./src/content/blog/", import.meta.url);
/** @type {Record<string, string>} */
const blogLastmod = Object.fromEntries(
  readdirSync(blogDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const fm = readFileSync(new URL(f, blogDir), "utf8").split("---")[1] ?? "";
      const date = fm.match(/^updated:\s*(\S+)/m)?.[1] ?? fm.match(/^published:\s*(\S+)/m)?.[1];
      return [`${SITE_URL}/blog/${f.replace(/\.md$/, "")}`, date ? new Date(date).toISOString() : ""];
    }),
);

// The marketing site reads its copy, clips and A/B tests straight from the
// Wasp app's source (../src/marketing, ../src/landing-page), so there is one
// source of truth. Those files import a few npm packages that live in the
// app's node_modules; point them at this package's copies so the site builds
// on its own (Vercel / Cloudflare Pages with "site" as the root directory).
/** @param {string} pkg */
const fromHere = (pkg) => fileURLToPath(new URL(`./node_modules/${pkg}`, import.meta.url));

export default defineConfig({
  site: SITE_URL,
  trailingSlash: "never",
  build: { format: "file" },
  integrations: [
    sitemap({
      filter: (page) => !page.includes("/404"),
      serialize(item) {
        const lastmod = blogLastmod[item.url.replace(/\/$/, "")];
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: { alias: { zod: fromHere("zod") } },
    server: { fs: { allow: [".."] } },
  },
});
