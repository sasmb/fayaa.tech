import { BRAND, SITE_URL } from "../config";
import { getPosts } from "../lib/blog";
import { HOME_FAQ } from "../lib/homeFaq";
import { LANDING_PAGES } from "../lib/landingPages";
import { FACTS } from "../lib/llms";
import { PRICING_FAQ } from "../lib/pricing";

/** /llms-full.txt: the site's answers and guides as one plain-text document for AI assistants. */
export async function GET() {
  const posts = await getPosts();
  const qa = (items: { q: string; a: string }[]) => items.flatMap((i) => [`### ${i.q}`, "", i.a, ""]);
  const lines = [
    `# ${BRAND.name}: ${BRAND.tagline}`,
    "",
    `> ${BRAND.description}`,
    "",
    `Source: ${SITE_URL}`,
    "",
    "## Key facts",
    "",
    ...FACTS.map((f) => `- ${f}`),
    "",
    "## About FAYAA",
    "",
    ...qa(HOME_FAQ),
    "## Pricing",
    "",
    `Page: ${SITE_URL}/pricing`,
    "",
    ...qa(PRICING_FAQ),
    ...LANDING_PAGES.flatMap((p) => [`## ${p.eyebrow}`, "", `Page: ${SITE_URL}/${p.slug}`, "", p.intro, "", ...qa([p.answer, ...p.faq])]),
    "## Guides",
    "",
    ...posts.flatMap((p) => [`### ${p.data.title}`, "", `Page: ${SITE_URL}/blog/${p.id}`, "", (p.body ?? "").trim(), ""]),
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
