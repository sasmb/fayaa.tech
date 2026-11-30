import { describe, expect, it, vi } from "vitest";

import {
  buildSheetPrompt,
  DesignError,
  EMPTY_DESIGN,
  fitDesign,
  parseDesign,
  seededRandom,
  shuffleDesign,
  suggestName,
  type InfluencerDesign,
} from "./design";
import { INFLUENCER_PRESETS } from "./presets";
import { influencerSheetCredits, quoteFromEstimate, SOUL_FALLBACK_USD_PER_IMAGE } from "./pricing";
import { parseEstimateUsd } from "../video-studio/hf/generation/platform";
import { INFLUENCER_TIMEOUT_MS, syncInfluencer, type InfluencerRow } from "./sync";
import { groupsFor, optionAllowed, TRAIT_GROUPS } from "./traits";
import { creditsToProviderCents } from "../video-studio/pricing";

describe("trait catalog", () => {
  it("has unique option ids in every group", () => {
    for (const group of TRAIT_GROUPS) {
      const ids = group.options.map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("hides human-only groups for other species", () => {
    const ids = groupsFor("cat").map((g) => g.id);
    expect(ids).not.toContain("ethnicity");
    expect(ids).not.toContain("skinTone");
    expect(ids).toContain("hairStyle");
  });
});

describe("parseDesign", () => {
  const base: InfluencerDesign = {
    species: "human",
    level: "natural",
    traits: { gender: ["female"], hairStyle: ["braids"] },
    brief: "  red coat  ",
  };

  it("accepts a valid design and trims the brief", () => {
    expect(parseDesign(base)).toEqual({ ...base, brief: "red coat" });
  });

  it("rejects unknown options and groups", () => {
    expect(() => parseDesign({ ...base, traits: { gender: ["robot"] } })).toThrow(DesignError);
    expect(() => parseDesign({ ...base, traits: { wings: ["big"] } })).toThrow(DesignError);
  });

  it("rejects too many picks", () => {
    expect(() => parseDesign({ ...base, traits: { gender: ["female", "male"] } })).toThrow(/at most 1/);
  });

  it("rejects options above the look level", () => {
    expect(() => parseDesign({ ...base, traits: { hairStyle: ["mohawk"] } })).toThrow(/Bold/);
    expect(parseDesign({ ...base, level: "bold", traits: { hairStyle: ["mohawk"] } }).traits.hairStyle).toEqual([
      "mohawk",
    ]);
  });

  it("rejects human-only groups on animals", () => {
    expect(() => parseDesign({ ...base, species: "dog", traits: { ethnicity: ["european"] } })).toThrow(
      /only for human/
    );
  });

  it("accepts every preset", () => {
    for (const preset of INFLUENCER_PRESETS) {
      expect(() => parseDesign(preset.design)).not.toThrow();
    }
  });
});

describe("fitDesign", () => {
  it("drops picks that no longer fit after switching species or look", () => {
    const fitted = fitDesign({
      species: "frog",
      level: "natural",
      traits: { ethnicity: ["european"], hairStyle: ["mohawk"], build: ["slim"] },
      brief: "",
    });
    expect(fitted.traits).toEqual({ build: ["slim"] });
  });
});

describe("shuffleDesign", () => {
  it("keeps picked groups and fills the rest with valid options", () => {
    const start: InfluencerDesign = { ...EMPTY_DESIGN, traits: { gender: ["female"] } };
    for (let seed = 1; seed < 40; seed++) {
      const shuffled = shuffleDesign(start, seededRandom(seed));
      expect(shuffled.traits.gender).toEqual(["female"]);
      expect(shuffled.traits.facialHair).toEqual(["none"]);
      expect(() => parseDesign(shuffled)).not.toThrow();
      expect(shuffled.traits.hairStyle).toHaveLength(1);
    }
  });

  it("is reproducible from a seed", () => {
    expect(shuffleDesign(EMPTY_DESIGN, seededRandom(7))).toEqual(shuffleDesign(EMPTY_DESIGN, seededRandom(7)));
  });

  it("never picks options above the look level", () => {
    for (let seed = 1; seed < 40; seed++) {
      const shuffled = shuffleDesign(EMPTY_DESIGN, seededRandom(seed));
      for (const group of TRAIT_GROUPS) {
        for (const id of shuffled.traits[group.id] ?? []) {
          expect(optionAllowed(group.options.find((o) => o.id === id)!, "natural")).toBe(true);
        }
      }
    }
  });
});

describe("buildSheetPrompt", () => {
  it("describes a two-panel sheet with the picked traits and brief", () => {
    const prompt = buildSheetPrompt({
      species: "human",
      level: "natural",
      traits: {
        gender: ["female"],
        ethnicity: ["west_african"],
        age: ["young_adult"],
        hairStyle: ["braids"],
        hairColor: ["blonde"],
        eyeShape: ["upturned"],
        eyeColor: ["hazel"],
        style: ["streetwear"],
        accessories: ["glasses", "watch"],
      },
      brief: "Lime mohair cardigan.",
    });
    expect(prompt).toContain("two panels side by side");
    expect(prompt).toContain("Subject: West African woman in their twenties.");
    expect(prompt).toContain("Hair: blonde long braids.");
    expect(prompt).toContain("upturned hazel eyes");
    expect(prompt).toContain("with glasses and a wristwatch");
    expect(prompt).toContain("Signature look: Lime mohair cardigan.");
  });

  it("describes animals as anthropomorphic characters", () => {
    const prompt = buildSheetPrompt({ ...EMPTY_DESIGN, species: "capybara" });
    expect(prompt).toContain("anthropomorphic capybara");
    expect(suggestName({ ...EMPTY_DESIGN, species: "capybara" })).toMatch(/^Anthropomorphic capybara/);
  });
});

describe("influencer pricing", () => {
  it("charges more than the provider cost for every option", () => {
    for (const resolution of ["720p", "1080p"] as const) {
      for (const batch of [1, 4] as const) {
        const credits = influencerSheetCredits(resolution, batch);
        expect(creditsToProviderCents(credits)).toBeGreaterThanOrEqual(
          Math.round(SOUL_FALLBACK_USD_PER_IMAGE[resolution] * batch * 100)
        );
      }
    }
    expect(influencerSheetCredits("1080p", 4)).toBeGreaterThan(influencerSheetCredits("720p", 1));
  });

  it("prices from Higgsfield's live estimate when it answers", () => {
    expect(parseEstimateUsd({ usd: "0.094" })).toBe(0.094);
    expect(parseEstimateUsd({ usd: 0.5 })).toBe(0.5);
    expect(parseEstimateUsd({ usd: "n/a" })).toBeNull();
    expect(parseEstimateUsd(null)).toBeNull();
    // $0.094 x 30 credits/$ x 1.5 markup = 4.23 -> 5 credits
    expect(quoteFromEstimate(0.094, "720p", 1)).toEqual({ credits: 5, source: "live" });
    expect(quoteFromEstimate(null, "1080p", 4)).toEqual({
      credits: influencerSheetCredits("1080p", 4),
      source: "fallback",
    });
  });
});

describe("syncInfluencer", () => {
  const row: InfluencerRow = {
    id: "inf_1",
    userId: "user_1",
    requestId: "req_1",
    status: "PROCESSING",
    creditsCharged: 6,
    createdAt: new Date("2026-11-30T08:00:00Z"),
  };

  function entities(count = 1) {
    return {
      AiInfluencer: { updateMany: vi.fn().mockResolvedValue({ count }) },
      User: { update: vi.fn().mockResolvedValue({}) },
    };
  }

  it("saves finished sheets, using the stored copy when it works", async () => {
    const e = entities();
    const outcome = await syncInfluencer(row, e, {
      status: async () => ({
        status: "completed",
        requestId: "req_1",
        images: [{ url: "https://cdn/a.png" }, { url: "https://cdn/b.png" }],
      }),
      persistImage: async (url, _row, index) => {
        if (index === 1) throw new Error("bucket down");
        return url.replace("cdn", "ours");
      },
      now: () => row.createdAt.getTime() + 60_000,
    });
    expect(outcome).toBe("COMPLETED");
    expect(e.AiInfluencer.updateMany).toHaveBeenCalledWith({
      where: { id: "inf_1", status: "PROCESSING" },
      data: {
        status: "COMPLETED",
        sheetUrls: ["https://ours/a.png", "https://cdn/b.png"],
        selectedSheetUrl: "https://ours/a.png",
        error: null,
      },
    });
    expect(e.User.update).not.toHaveBeenCalled();
  });

  it("refunds once when the render fails", async () => {
    const e = entities();
    const outcome = await syncInfluencer(row, e, {
      status: async () => ({ status: "nsfw", requestId: "req_1" }),
      persistImage: async (url) => url,
    });
    expect(outcome).toBe("FAILED");
    expect(e.User.update).toHaveBeenCalledWith({
      where: { id: "user_1" },
      data: { credits: { increment: 6 } },
    });
  });

  it("does not refund twice when another worker already settled it", async () => {
    const e = entities(0);
    await syncInfluencer(row, e, {
      status: async () => ({ status: "failed", requestId: "req_1", error: "boom" }),
      persistImage: async (url) => url,
    });
    expect(e.User.update).not.toHaveBeenCalled();
  });

  it("keeps waiting on a transient poll error, then times out with a refund", async () => {
    const e = entities();
    const failing = { status: async () => Promise.reject(new Error("network")), persistImage: async (u: string) => u };
    expect(await syncInfluencer(row, e, { ...failing, now: () => row.createdAt.getTime() + 1000 })).toBe(
      "PROCESSING"
    );
    expect(
      await syncInfluencer(row, e, { ...failing, now: () => row.createdAt.getTime() + INFLUENCER_TIMEOUT_MS + 1 })
    ).toBe("FAILED");
    expect(e.User.update).toHaveBeenCalledTimes(1);
  });
});
