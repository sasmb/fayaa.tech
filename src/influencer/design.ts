/**
 * An AI Influencer design: species, look level, trait picks and a brief.
 * Pure functions to validate, shuffle and turn a design into the prompt for
 * a two-panel character sheet. Shared by the builder UI and the server.
 */
import {
  groupsFor,
  LOOK_LEVEL_INFO,
  LOOK_LEVELS,
  optionAllowed,
  SPECIES,
  SPECIES_INFO,
  TRAIT_GROUP_BY_ID,
  TRAIT_GROUPS,
  type LookLevel,
  type Species,
  type TraitGroupId,
} from "./traits";

export const MAX_BRIEF_LENGTH = 1500;
export const MAX_NAME_LENGTH = 60;
export const SEED_MAX = 1_000_000;

export type InfluencerTraits = Partial<Record<TraitGroupId, string[]>>;

export type InfluencerDesign = {
  species: Species;
  level: LookLevel;
  traits: InfluencerTraits;
  /** Free text: outfit, signature look, vibe. Added after the traits. */
  brief: string;
};

export const EMPTY_DESIGN: InfluencerDesign = {
  species: "human",
  level: "natural",
  traits: {},
  brief: "",
};

export class DesignError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesignError";
  }
}

/**
 * Checks an untrusted design and returns a clean copy. Unknown options, picks
 * over a group's limit, options above the look level and human-only groups on
 * a non-human are errors, so the client and server agree on what is valid.
 */
export function parseDesign(input: unknown): InfluencerDesign {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new DesignError("Missing character design.");
  }
  const raw = input as Record<string, unknown>;
  const species = (raw.species ?? "human") as Species;
  if (!SPECIES.includes(species)) throw new DesignError("Unknown character type.");
  const level = (raw.level ?? "natural") as LookLevel;
  if (!LOOK_LEVELS.includes(level)) throw new DesignError("Unknown look level.");

  const brief = typeof raw.brief === "string" ? raw.brief.trim() : "";
  if (brief.length > MAX_BRIEF_LENGTH) {
    throw new DesignError(`Keep the description under ${MAX_BRIEF_LENGTH} characters.`);
  }

  const rawTraits =
    raw.traits && typeof raw.traits === "object" && !Array.isArray(raw.traits)
      ? (raw.traits as Record<string, unknown>)
      : {};
  const allowedGroups = new Set(groupsFor(species).map((g) => g.id));
  const traits: InfluencerTraits = {};
  for (const [groupId, value] of Object.entries(rawTraits)) {
    const group = TRAIT_GROUP_BY_ID[groupId as TraitGroupId];
    if (!group) throw new DesignError(`Unknown trait group: ${groupId}`);
    if (!Array.isArray(value)) throw new DesignError(`${group.label}: pick from the list.`);
    const picks = [...new Set(value.filter((v): v is string => typeof v === "string"))];
    if (picks.length === 0) continue;
    if (!allowedGroups.has(group.id)) {
      throw new DesignError(`${group.label} is only for human characters.`);
    }
    if (picks.length > group.max) {
      throw new DesignError(`${group.label}: pick at most ${group.max}.`);
    }
    for (const pick of picks) {
      const option = group.options.find((o) => o.id === pick);
      if (!option) throw new DesignError(`${group.label}: unknown option "${pick}".`);
      if (!optionAllowed(option, level)) {
        throw new DesignError(
          `${group.label}: "${option.label}" needs the ${LOOK_LEVEL_INFO[option.minLevel!].label} look.`
        );
      }
    }
    traits[group.id] = picks;
  }

  return { species, level, traits, brief };
}

/**
 * Drops picks that no longer fit after the species or look level changes,
 * instead of failing. Used by the builder when the user switches either.
 */
export function fitDesign(design: InfluencerDesign): InfluencerDesign {
  const allowedGroups = new Set(groupsFor(design.species).map((g) => g.id));
  const traits: InfluencerTraits = {};
  for (const group of TRAIT_GROUPS) {
    if (!allowedGroups.has(group.id)) continue;
    const picks = (design.traits[group.id] ?? []).filter((id) => {
      const option = group.options.find((o) => o.id === id);
      return option && optionAllowed(option, design.level);
    });
    if (picks.length) traits[group.id] = picks.slice(0, group.max);
  }
  return { ...design, traits };
}

/** Small seeded PRNG (mulberry32) so a shuffle can be reproduced from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed(random: () => number = Math.random): number {
  return 1 + Math.floor(random() * (SEED_MAX - 1));
}

function pickCount(range: [number, number], random: () => number): number {
  const [min, max] = range;
  return min + Math.floor(random() * (max - min + 1));
}

const FEMININE = new Set(["female", "trans_woman"]);

/**
 * Fills every group the user left empty with random picks that fit the look
 * level. Groups the user already picked are kept ("locked").
 */
export function shuffleDesign(
  design: InfluencerDesign,
  random: () => number = Math.random
): InfluencerDesign {
  const traits: InfluencerTraits = { ...design.traits };
  for (const group of groupsFor(design.species)) {
    if (traits[group.id]?.length) continue;
    const options = group.options.filter((o) => optionAllowed(o, design.level));
    if (!options.length) continue;
    const count = Math.min(group.max, pickCount(group.shufflePick ?? [1, 1], random));
    if (count === 0) continue;

    if (group.id === "facialHair" && FEMININE.has(traits.gender?.[0] ?? "")) {
      traits.facialHair = ["none"];
      continue;
    }
    const pool = [...options];
    const picks: string[] = [];
    while (picks.length < count && pool.length) {
      const [option] = pool.splice(Math.floor(random() * pool.length), 1);
      picks.push(option!.id);
    }
    traits[group.id] = picks;
  }
  return { ...design, traits };
}

function optionPrompts(design: InfluencerDesign, groupId: TraitGroupId): string[] {
  const group = TRAIT_GROUP_BY_ID[groupId];
  return (design.traits[groupId] ?? []).flatMap((id) => {
    const option = group.options.find((o) => o.id === id);
    return option ? [option.prompt] : [];
  });
}

function one(design: InfluencerDesign, groupId: TraitGroupId): string | undefined {
  return optionPrompts(design, groupId)[0];
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The subject line, e.g. "West African woman in their twenties". */
export function describeSubject(design: InfluencerDesign): string {
  const gender = one(design, "gender");
  if (design.species !== "human") {
    const base = SPECIES_INFO[design.species].prompt;
    return gender ? `${base}, presenting as a ${gender}` : base;
  }
  const heritage = one(design, "ethnicity");
  const age = one(design, "age");
  return [heritage, gender ?? "person", age].filter(Boolean).join(" ");
}

/**
 * Builds the image prompt for a two-panel character sheet: a front close-up
 * and a full-body shot on a clean background, so one image fixes the
 * character's face, body and outfit for later scenes and animation.
 */
export function buildSheetPrompt(design: InfluencerDesign): string {
  const lines: string[] = [];
  lines.push(
    "Character reference sheet of one original virtual influencer, photographed as two panels side by side.",
    "Left panel: tight front-facing head-and-shoulders portrait with the whole head and hair in frame.",
    "Right panel: full-body standing shot of the same character, front-facing, arms relaxed at the sides.",
    "Both panels: pure white seamless studio background, bright soft even light, neutral calm expression, identical face, hair and outfit."
  );

  lines.push(`Subject: ${describeSubject(design)}.`);

  const eyeShape = one(design, "eyeShape");
  const eyeColor = one(design, "eyeColor");
  const eyes =
    eyeShape && eyeColor ? `${eyeShape.replace(/ eyes$/, "")} ${eyeColor}` : eyeShape ?? eyeColor;
  const look = [one(design, "skinTone"), one(design, "headShape"), eyes].filter(Boolean) as string[];
  if (look.length) lines.push(`Face: ${list(look)}.`);

  const features = [...optionPrompts(design, "faceFeatures"), ...optionPrompts(design, "distinctive")];
  if (features.length) lines.push(`Details: ${list(features)}.`);

  const hairStyle = one(design, "hairStyle");
  const hairColor = one(design, "hairColor");
  const hair =
    hairStyle === "a shaved bald head"
      ? hairStyle
      : hairStyle && hairColor
        ? `${hairColor} ${hairStyle.replace(/^an? /, "")}`
        : hairStyle ?? (hairColor ? `${hairColor} hair` : undefined);
  const facialHair = one(design, "facialHair");
  const hairBits = [hair, facialHair].filter(Boolean) as string[];
  if (hairBits.length) lines.push(`Hair: ${list(hairBits)}.`);

  const body = [one(design, "build"), one(design, "height"), ...optionPrompts(design, "proportions")].filter(
    Boolean
  ) as string[];
  if (body.length) lines.push(`Body: ${list(body)}.`);

  const outfit = one(design, "style");
  const accessories = optionPrompts(design, "accessories");
  if (outfit || accessories.length) {
    const parts = [outfit ? `wearing a ${outfit}` : undefined, accessories.length ? `with ${list(accessories)}` : undefined]
      .filter(Boolean)
      .join(", ");
    lines.push(`Styling: ${parts}.`);
  }

  if (design.brief) lines.push(`Signature look: ${design.brief}`);
  lines.push(LOOK_LEVEL_INFO[design.level].prompt);
  lines.push(
    "Hyper-realistic photo, natural skin texture, sharp focus, 85mm lens. No text, no logos, no watermark, no extra people."
  );
  return lines.join(" ");
}

/** How many traits the user has picked, for the builder summary. */
export function pickedCount(design: InfluencerDesign): number {
  return Object.values(design.traits).reduce((sum, picks) => sum + (picks?.length ?? 0), 0);
}

/** A default name from the design, e.g. "Natural West African woman". */
export function suggestName(design: InfluencerDesign): string {
  const subject = describeSubject(design).split(",")[0]!.replace(/ in their .*$/, "");
  const name = subject.charAt(0).toUpperCase() + subject.slice(1);
  return name.slice(0, MAX_NAME_LENGTH);
}
