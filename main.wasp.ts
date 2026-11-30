/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/// <reference types="vite/client" />
/// <reference path=".wasp/out/types/app/sdk/register.ts" />
import { app, page, route } from "@wasp.sh/spec";

import { App } from "./src/client/App" with { type: "ref" };
import { NotFoundPage } from "./src/client/components/NotFoundPage" with { type: "ref" };
import {
  clientEnvValidationSchema,
  serverEnvValidationSchema,
} from "./src/env" with { type: "ref" };
import { RootPage } from "./src/marketing/RootPage" with { type: "ref" };
import { seedMockUsers } from "./src/server/scripts/dbSeeds" with { type: "ref" };

import { adminSpec } from "./src/admin/admin.wasp";
import { analyticsSpec } from "./src/analytics/analytics.wasp";
import { authConfig, authSpec } from "./src/auth/auth.wasp";
import { head } from "./src/client/head.wasp";
import { fileUploadSpec } from "./src/file-upload/file-upload.wasp";
import { paymentSpec } from "./src/payment/payment.wasp";
import { emailSender } from "./src/server/emailSender.wasp";
import { userSpec } from "./src/user/user.wasp";
import { videoStudioSpec } from "./src/video-studio/video-studio.wasp";
import { legalSpec } from "./src/legal/legal.wasp";
import { marketingSpec } from "./src/marketing/marketing.wasp";
import { mcpSpec } from "./src/mcp/mcp.wasp";
import { influencerSpec } from "./src/influencer/influencer.wasp";

export default app({
  name: "FayaaAI",
  wasp: { version: "^0.26.0" },
  title: "FAYAA — The All-in-One Content Creation Studio",
  head,
  auth: authConfig,
  db: {
    // Run `wasp db seed` to seed the database with the seed functions below:
    seeds: [
      // Populates the database with a bunch of fake users to work with during development.
      seedMockUsers,
    ],
  },
  client: {
    rootComponent: App,
    envValidationSchema: clientEnvValidationSchema,
  },
  server: {
    envValidationSchema: serverEnvValidationSchema,
  },
  emailSender,
  spec: [
    // Prerendering routes with static content creates HTML files at build time that are served immediately,
    // improving SEO, search engine/AI crawling, and performance: https://wasp.sh/docs/advanced/prerendering
    // RootPage renders the app's LandingPage, or redirects to the marketing
    // site (site/) once REACT_APP_MARKETING_SITE_URL is set for app.fayaa.tech.
    route("LandingPageRoute", "/", page(RootPage), { prerender: true }),
    route("NotFoundRoute", "*", page(NotFoundPage)),
    authSpec,
    userSpec,
    paymentSpec,
    fileUploadSpec,
    analyticsSpec,
    adminSpec,
    videoStudioSpec,
    legalSpec,
    marketingSpec,
    mcpSpec,
    influencerSpec,
  ],
});
