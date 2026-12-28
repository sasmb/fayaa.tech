import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { InfluencerPage } from "./InfluencerPage" with { type: "ref" };
import {
  createAiInfluencer,
  deleteAiInfluencer,
  getAiInfluencerQuote,
  getAiInfluencers,
  syncAiInfluencers,
  updateAiInfluencer,
} from "./operations" with { type: "ref" };

export const influencerSpec: Spec = [
  route("InfluencerRoute", "/influencer", page(InfluencerPage, { authRequired: true })),
  query(getAiInfluencers, { entities: ["AiInfluencer"] }),
  query(getAiInfluencerQuote, { entities: [] }),
  action(createAiInfluencer, { entities: ["User", "AiInfluencer"] }),
  action(syncAiInfluencers, { entities: ["User", "AiInfluencer"] }),
  action(updateAiInfluencer, { entities: ["AiInfluencer"] }),
  action(deleteAiInfluencer, { entities: ["AiInfluencer"] }),
];
