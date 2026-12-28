/**
 * The AI Influencer trait catalog. Shared by the builder UI and the server.
 *
 * A character is a set of picks from these groups plus a free-text brief.
 * Each option carries the words it adds to the image prompt, and the lowest
 * "look" level it belongs to, so Natural characters stay believable while
 * Bold and Wild unlock stranger options.
 */

export const LOOK_LEVELS = ["natural", "bold", "wild"] as const;
export type LookLevel = (typeof LOOK_LEVELS)[number];

export const LOOK_LEVEL_INFO: Record<LookLevel, { label: string; hint: string; prompt: string }> = {
  natural: {
    label: "Natural",
    hint: "Believable, everyday people",
    prompt: "Believable, real-world proportions and features, like a real person you could meet.",
  },
  bold: {
    label: "Bold",
    hint: "Editorial casting, striking and a little unusual",
    prompt:
      "Fashion-editorial casting look: striking and slightly unusual, but still a photoreal person.",
  },
  wild: {
    label: "Wild",
    hint: "Exaggerated, surreal character design",
    prompt:
      "Exaggerated, surreal character design with bold proportions, rendered as a photoreal being.",
  },
};

export const SPECIES = [
  "human",
  "cat",
  "dog",
  "frog",
  "bird",
  "capybara",
  "insect",
] as const;
export type Species = (typeof SPECIES)[number];

export const SPECIES_INFO: Record<Species, { label: string; prompt: string }> = {
  human: { label: "Human", prompt: "person" },
  cat: { label: "Cat", prompt: "anthropomorphic cat character with a feline head, fur and whiskers, standing upright like a person" },
  dog: { label: "Dog", prompt: "anthropomorphic dog character with a canine head and fur, standing upright like a person" },
  frog: { label: "Frog", prompt: "anthropomorphic frog character with smooth amphibian skin, standing upright like a person" },
  bird: { label: "Bird", prompt: "anthropomorphic bird character with a beak and feathers, standing upright like a person" },
  capybara: { label: "Capybara", prompt: "anthropomorphic capybara character with a capybara head and coarse fur, standing upright like a person" },
  insect: { label: "Insect", prompt: "anthropomorphic insect character with antennae and a glossy exoskeleton, standing upright like a person" },
};

export type TraitOption = {
  id: string;
  label: string;
  /** Words added to the prompt. */
  prompt: string;
  /** Lowest look level this option is offered at. Defaults to natural. */
  minLevel?: LookLevel;
};

export type TraitGroupId =
  | "gender"
  | "age"
  | "ethnicity"
  | "skinTone"
  | "eyeShape"
  | "eyeColor"
  | "hairStyle"
  | "hairColor"
  | "facialHair"
  | "headShape"
  | "faceFeatures"
  | "distinctive"
  | "build"
  | "height"
  | "proportions"
  | "style"
  | "accessories";

export type TraitSection = "identity" | "face" | "hair" | "body" | "style";

export type TraitGroup = {
  id: TraitGroupId;
  label: string;
  section: TraitSection;
  /** How many options may be picked at once. */
  max: number;
  /** Only offered for human characters. */
  humanOnly?: boolean;
  /** How many options a shuffle picks: [min, max]. Defaults to [1, 1]. */
  shufflePick?: [number, number];
  options: TraitOption[];
};

export const SECTIONS: { id: TraitSection; label: string }[] = [
  { id: "identity", label: "Identity" },
  { id: "face", label: "Face" },
  { id: "hair", label: "Hair" },
  { id: "body", label: "Body" },
  { id: "style", label: "Style" },
];

export const TRAIT_GROUPS: readonly TraitGroup[] = [
  {
    id: "gender",
    label: "Gender",
    section: "identity",
    max: 1,
    options: [
      { id: "female", label: "Female", prompt: "woman" },
      { id: "male", label: "Male", prompt: "man" },
      { id: "non_binary", label: "Non-binary", prompt: "androgynous non-binary person" },
      { id: "trans_woman", label: "Trans woman", prompt: "trans woman" },
      { id: "trans_man", label: "Trans man", prompt: "trans man" },
    ],
  },
  {
    id: "age",
    label: "Age",
    section: "identity",
    max: 1,
    humanOnly: true,
    options: [
      { id: "young_adult", label: "20s", prompt: "in their twenties" },
      { id: "adult", label: "30s", prompt: "in their thirties" },
      { id: "mature", label: "40s–50s", prompt: "in their late forties" },
      { id: "senior", label: "60+", prompt: "in their sixties, with natural signs of age" },
    ],
  },
  {
    id: "ethnicity",
    label: "Heritage",
    section: "identity",
    max: 1,
    humanOnly: true,
    options: [
      { id: "west_african", label: "West African", prompt: "West African" },
      { id: "east_african", label: "East African", prompt: "East African" },
      { id: "east_asian", label: "East Asian", prompt: "East Asian" },
      { id: "south_asian", label: "South Asian", prompt: "South Asian" },
      { id: "southeast_asian", label: "Southeast Asian", prompt: "Southeast Asian" },
      { id: "european", label: "European", prompt: "European" },
      { id: "middle_eastern", label: "Middle Eastern", prompt: "Middle Eastern" },
      { id: "latin_american", label: "Latin American", prompt: "Latin American" },
      { id: "mixed", label: "Mixed", prompt: "mixed-heritage" },
    ],
  },
  {
    id: "skinTone",
    label: "Skin tone",
    section: "identity",
    max: 1,
    humanOnly: true,
    options: [
      { id: "porcelain", label: "Porcelain", prompt: "porcelain skin" },
      { id: "fair", label: "Fair", prompt: "fair skin" },
      { id: "light", label: "Light", prompt: "light skin" },
      { id: "olive", label: "Olive", prompt: "olive skin" },
      { id: "tan", label: "Tan", prompt: "tan skin" },
      { id: "brown", label: "Brown", prompt: "brown skin" },
      { id: "deep", label: "Deep brown", prompt: "deep brown skin" },
      { id: "ebony", label: "Ebony", prompt: "rich ebony skin" },
    ],
  },
  {
    id: "eyeShape",
    label: "Eye shape",
    section: "face",
    max: 1,
    humanOnly: true,
    options: [
      { id: "almond", label: "Almond", prompt: "almond-shaped eyes" },
      { id: "round", label: "Round", prompt: "round eyes" },
      { id: "monolid", label: "Monolid", prompt: "monolid eyes" },
      { id: "hooded", label: "Hooded", prompt: "hooded eyes" },
      { id: "upturned", label: "Upturned", prompt: "upturned eyes" },
      { id: "downturned", label: "Downturned", prompt: "downturned eyes" },
      { id: "large", label: "Large", prompt: "large eyes" },
      { id: "wide_set", label: "Wide-set", prompt: "wide-set eyes", minLevel: "bold" },
      { id: "close_set", label: "Close-set", prompt: "close-set eyes", minLevel: "bold" },
      { id: "huge", label: "Huge", prompt: "huge, doll-like eyes", minLevel: "wild" },
    ],
  },
  {
    id: "eyeColor",
    label: "Eye color",
    section: "face",
    max: 1,
    options: [
      { id: "brown", label: "Brown", prompt: "brown eyes" },
      { id: "dark", label: "Near black", prompt: "near-black eyes" },
      { id: "hazel", label: "Hazel", prompt: "hazel eyes" },
      { id: "green", label: "Green", prompt: "green eyes" },
      { id: "blue", label: "Blue", prompt: "blue eyes" },
      { id: "grey", label: "Grey", prompt: "grey eyes" },
      { id: "amber", label: "Amber", prompt: "amber eyes" },
      { id: "ice", label: "Ice blue", prompt: "pale ice-blue eyes", minLevel: "bold" },
      { id: "violet", label: "Violet", prompt: "vivid violet eyes", minLevel: "wild" },
    ],
  },
  {
    id: "headShape",
    label: "Face shape",
    section: "face",
    max: 1,
    humanOnly: true,
    options: [
      { id: "oval", label: "Oval", prompt: "oval face" },
      { id: "round", label: "Round", prompt: "round face" },
      { id: "square", label: "Square", prompt: "square jaw" },
      { id: "heart", label: "Heart", prompt: "heart-shaped face" },
      { id: "long", label: "Long", prompt: "long face" },
      { id: "high_forehead", label: "High forehead", prompt: "very high forehead", minLevel: "bold" },
      { id: "tiny_head", label: "Tiny head", prompt: "noticeably tiny head for the body", minLevel: "bold" },
      { id: "mega_jaw", label: "Mega jaw", prompt: "huge chiselled hero jaw", minLevel: "wild" },
    ],
  },
  {
    id: "faceFeatures",
    label: "Features",
    section: "face",
    max: 4,
    shufflePick: [0, 2],
    options: [
      { id: "freckles", label: "Freckles", prompt: "freckles" },
      { id: "dimples", label: "Dimples", prompt: "dimples" },
      { id: "cheekbones", label: "High cheekbones", prompt: "high cheekbones" },
      { id: "full_lips", label: "Full lips", prompt: "full lips" },
      { id: "thick_brows", label: "Thick brows", prompt: "thick eyebrows" },
      { id: "beauty_mark", label: "Beauty mark", prompt: "a beauty mark" },
      { id: "small_nose", label: "Small nose", prompt: "a small nose" },
      { id: "wide_smile", label: "Wide mouth", prompt: "a wide mouth" },
      { id: "eye_bags", label: "Tired eyes", prompt: "heavy under-eye bags" },
      { id: "button_nose", label: "Button nose", prompt: "a button nose", minLevel: "bold" },
      { id: "gap_teeth", label: "Gap teeth", prompt: "a gap between the front teeth", minLevel: "bold" },
      { id: "unibrow", label: "Unibrow", prompt: "a unibrow", minLevel: "bold" },
      { id: "jug_ears", label: "Big ears", prompt: "large protruding ears", minLevel: "bold" },
      { id: "buck_teeth", label: "Buck teeth", prompt: "buck teeth", minLevel: "wild" },
    ],
  },
  {
    id: "distinctive",
    label: "Signature details",
    section: "face",
    max: 2,
    shufflePick: [0, 1],
    options: [
      { id: "odd_eyes", label: "Two-tone eyes", prompt: "heterochromia, one eye a different color" },
      { id: "face_tattoo", label: "Face tattoo", prompt: "a small face tattoo" },
      { id: "nose_ring", label: "Nose piercing", prompt: "a septum piercing" },
      { id: "ear_piercings", label: "Ear piercings", prompt: "multiple ear piercings" },
      { id: "brow_slits", label: "Brow slits", prompt: "shaved slits in one eyebrow" },
      { id: "scar", label: "Scar", prompt: "a small scar across one eyebrow" },
      { id: "lashes", label: "Big lashes", prompt: "dramatic long eyelashes" },
      { id: "braces", label: "Braces", prompt: "metal braces on the teeth" },
      { id: "gold_grill", label: "Gold grill", prompt: "a gold tooth grill", minLevel: "bold" },
      { id: "face_gems", label: "Face gems", prompt: "small face gems", minLevel: "bold" },
      { id: "no_brows", label: "No brows", prompt: "no eyebrows", minLevel: "bold" },
      { id: "elf_ears", label: "Pointed ears", prompt: "pointed elf-like ears", minLevel: "wild" },
    ],
  },
  {
    id: "hairStyle",
    label: "Hairstyle",
    section: "hair",
    max: 1,
    options: [
      { id: "long", label: "Long", prompt: "long hair" },
      { id: "short", label: "Short", prompt: "short hair" },
      { id: "bob", label: "Bob", prompt: "a sleek bob" },
      { id: "curly", label: "Curls", prompt: "voluminous curly hair" },
      { id: "afro", label: "Afro", prompt: "a full afro" },
      { id: "braids", label: "Braids", prompt: "long braids" },
      { id: "locs", label: "Locs", prompt: "shoulder-length locs" },
      { id: "buzz", label: "Buzz cut", prompt: "a buzz cut" },
      { id: "bald", label: "Bald", prompt: "a shaved bald head" },
      { id: "ponytail", label: "Ponytail", prompt: "a high ponytail" },
      { id: "mullet", label: "Mullet", prompt: "a mullet" },
      { id: "bowl", label: "Bowl cut", prompt: "a bowl cut", minLevel: "bold" },
      { id: "mohawk", label: "Mohawk", prompt: "a tall mohawk", minLevel: "bold" },
      { id: "beehive", label: "Beehive", prompt: "a towering beehive updo", minLevel: "bold" },
      { id: "space_buns", label: "Space buns", prompt: "two round space buns", minLevel: "bold" },
      { id: "sculpted", label: "Sculpted", prompt: "a sculpted geometric hair shape like a box", minLevel: "wild" },
      { id: "spikes", label: "Spikes", prompt: "stiff spiked hair like a hedgehog", minLevel: "wild" },
    ],
  },
  {
    id: "hairColor",
    label: "Hair color",
    section: "hair",
    max: 1,
    options: [
      { id: "black", label: "Black", prompt: "jet-black" },
      { id: "dark_brown", label: "Dark brown", prompt: "dark brown" },
      { id: "chestnut", label: "Chestnut", prompt: "chestnut" },
      { id: "auburn", label: "Auburn", prompt: "auburn" },
      { id: "ginger", label: "Ginger", prompt: "ginger" },
      { id: "blonde", label: "Blonde", prompt: "blonde" },
      { id: "platinum", label: "Platinum", prompt: "platinum-blonde" },
      { id: "grey", label: "Grey", prompt: "silver-grey" },
      { id: "pink", label: "Pink", prompt: "pastel pink" },
      { id: "lilac", label: "Lilac", prompt: "lilac" },
      { id: "blue", label: "Blue", prompt: "electric blue" },
      { id: "green", label: "Green", prompt: "emerald green" },
    ],
  },
  {
    id: "facialHair",
    label: "Facial hair",
    section: "hair",
    max: 1,
    options: [
      { id: "none", label: "Clean", prompt: "clean-shaven" },
      { id: "stubble", label: "Stubble", prompt: "light stubble" },
      { id: "beard", label: "Full beard", prompt: "a full beard" },
      { id: "goatee", label: "Goatee", prompt: "a goatee" },
      { id: "moustache", label: "Moustache", prompt: "a moustache" },
      { id: "pencil", label: "Pencil", prompt: "a thin pencil moustache", minLevel: "bold" },
      { id: "horseshoe", label: "Horseshoe", prompt: "a heavy horseshoe moustache", minLevel: "bold" },
    ],
  },
  {
    id: "build",
    label: "Build",
    section: "body",
    max: 1,
    options: [
      { id: "slim", label: "Slim", prompt: "slim build" },
      { id: "athletic", label: "Athletic", prompt: "athletic build" },
      { id: "curvy", label: "Curvy", prompt: "curvy build" },
      { id: "muscular", label: "Muscular", prompt: "muscular build" },
      { id: "heavy", label: "Heavy", prompt: "heavy-set build" },
      { id: "bodybuilder", label: "Bodybuilder", prompt: "hyper-muscular bodybuilder build", minLevel: "bold" },
    ],
  },
  {
    id: "height",
    label: "Height",
    section: "body",
    max: 1,
    options: [
      { id: "petite", label: "Petite", prompt: "petite height" },
      { id: "average", label: "Average", prompt: "average height" },
      { id: "tall", label: "Tall", prompt: "tall" },
      { id: "very_tall", label: "Very tall", prompt: "very tall", minLevel: "bold" },
    ],
  },
  {
    id: "proportions",
    label: "Proportions",
    section: "body",
    max: 2,
    shufflePick: [0, 1],
    options: [
      { id: "long_limbs", label: "Long limbs", prompt: "long limbs" },
      { id: "broad_shoulders", label: "Broad shoulders", prompt: "broad shoulders" },
      { id: "tiny_waist", label: "Narrow waist", prompt: "a narrow waist" },
      { id: "short_legs", label: "Short legs", prompt: "short legs", minLevel: "bold" },
      { id: "long_neck", label: "Long neck", prompt: "an extremely long neck", minLevel: "bold" },
      { id: "egg_body", label: "Egg body", prompt: "a round egg-shaped torso", minLevel: "wild" },
    ],
  },
  {
    id: "style",
    label: "Look",
    section: "style",
    max: 1,
    options: [
      { id: "casual", label: "Casual", prompt: "relaxed casual outfit of jeans and a simple top" },
      { id: "streetwear", label: "Streetwear", prompt: "current streetwear outfit with layered pieces and sneakers" },
      { id: "sporty", label: "Sporty", prompt: "sporty athleisure outfit" },
      { id: "luxury", label: "Quiet luxury", prompt: "minimal quiet-luxury outfit in neutral tailoring" },
      { id: "tailored", label: "Suited", prompt: "sharp tailored suit" },
      { id: "y2k", label: "Y2K", prompt: "playful Y2K outfit with low-rise pieces and bright colors" },
      { id: "retro", label: "Retro", prompt: "retro 70s outfit" },
      { id: "goth", label: "Goth", prompt: "dark goth outfit in black leather and lace" },
      { id: "afro_modern", label: "Afro-modern", prompt: "modern outfit with bold African wax-print fabric" },
      { id: "techwear", label: "Techwear", prompt: "black technical techwear outfit with straps" },
      { id: "stage", label: "Stage", prompt: "theatrical stage costume", minLevel: "bold" },
    ],
  },
  {
    id: "accessories",
    label: "Accessories",
    section: "style",
    max: 3,
    shufflePick: [0, 1],
    options: [
      { id: "glasses", label: "Glasses", prompt: "glasses" },
      { id: "sunglasses", label: "Sunglasses", prompt: "sunglasses pushed up on the head" },
      { id: "headphones", label: "Headphones", prompt: "headphones around the neck" },
      { id: "jewelry", label: "Jewelry", prompt: "statement jewelry" },
      { id: "hat", label: "Hat", prompt: "a hat" },
      { id: "bag", label: "Bag", prompt: "a shoulder bag" },
      { id: "watch", label: "Watch", prompt: "a wristwatch" },
    ],
  },
];

export const TRAIT_GROUP_BY_ID: Record<TraitGroupId, TraitGroup> = Object.fromEntries(
  TRAIT_GROUPS.map((group) => [group.id, group])
) as Record<TraitGroupId, TraitGroup>;

export function levelRank(level: LookLevel): number {
  return LOOK_LEVELS.indexOf(level);
}

/** True when the option can be picked at this look level. */
export function optionAllowed(option: TraitOption, level: LookLevel): boolean {
  return levelRank(option.minLevel ?? "natural") <= levelRank(level);
}

/** Groups offered for a species: non-humans skip the human-only ones. */
export function groupsFor(species: Species): TraitGroup[] {
  return TRAIT_GROUPS.filter((group) => species === "human" || !group.humanOnly);
}
