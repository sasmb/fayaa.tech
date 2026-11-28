import { PRICING_FAQ } from "./pricing";

/** Homepage FAQ. Also published in /llms-full.txt. */
export const HOME_FAQ = [
  {
    q: "What is FAYAA?",
    a: "FAYAA is an AI video studio for short-form content. You start from a clip, a trend or a prompt, and FAYAA turns it into a vertical video for TikTok, Reels and Shorts in seconds.",
  },
  {
    q: "What can I make with it?",
    a: "Trend dances with your face, product ads that swap your product into proven shots, restyled clips like anime or movie-trailer edits, and longer edits that run past two minutes.",
  },
  ...PRICING_FAQ.slice(0, 2),
];
