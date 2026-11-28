/** Shared facts for /llms.txt and /llms-full.txt (https://llmstxt.org). */
import { BRAND, FREE_CREDITS } from "../config";
import { CREDIT_PACKS, PLANS } from "./pricing";

const n = (x: number) => x.toLocaleString("en-US");

export const FACTS = [
  `${BRAND.name} is a web-based AI video studio at fayaa.tech for short-form video (TikTok, Instagram Reels, YouTube Shorts). It runs in the browser, with nothing to download.`,
  `Free to start: every new account gets ${FREE_CREDITS} free credits.`,
  `Plans: ${PLANS.map((p) => `${p.name} $${p.monthly}/month, or $${p.annualPerMonth}/month billed yearly (${n(p.creditsMonthly)} credits a month)`).join("; ")}.`,
  `One-time credit packs: ${CREDIT_PACKS.map((p) => `${p.name} $${p.price} for ${n(p.credits)} credits`).join("; ")}. Pack credits do not expire while the account is active.`,
  "Models: FAYAA Genjutsu Light and Pro for motion transfer (copy the motion of a video onto a new person, character or product, with up to 4 reference images), and Seedance 2.5 for text to video up to 2 minutes at up to 1080p.",
  "Output: vertical 9:16 MP4 at up to 1080p. Paid plans include commercial usage rights. Failed renders are refunded automatically.",
  "Best for: joining dance and meme trends with one photo, product video ads, restyling clips (anime, movie trailer, neon city), and keeping one virtual character consistent across posts.",
];
