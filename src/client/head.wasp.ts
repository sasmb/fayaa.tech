import { type App } from "@wasp.sh/spec";

// Route-specific titles, descriptions, canonicals, and social cards are rendered
// by RouteMetadata so prerendered pages expose their own values.
export const head: App["head"] = [
  "<link rel='icon' href='/favicon.ico' sizes='any' />",
  "<link rel='icon' href='/favicon.svg' type='image/svg+xml' />",
  "<link rel='apple-touch-icon' href='/app-icon.png' />",
  "<link rel='preconnect' href='https://fonts.googleapis.com' />",
  "<link rel='preconnect' href='https://fonts.gstatic.com' />",
  "<link rel='stylesheet' href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@500;600&display=swap' />",
  "<meta name='author' content='FAYAA' />",
  "<meta property='og:site_name' content='FAYAA' />",
];
