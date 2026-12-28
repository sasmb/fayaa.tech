import type { InfluencerDesign } from "./design";

export type InfluencerPreset = {
  id: string;
  name: string;
  tagline: string;
  design: InfluencerDesign;
};

/** Starting points for the builder. Picking one fills the builder; nothing is generated. */
export const INFLUENCER_PRESETS: readonly InfluencerPreset[] = [
  {
    id: "lagos-lifestyle",
    name: "Lagos lifestyle creator",
    tagline: "Warm, confident, everyday glam",
    design: {
      species: "human",
      level: "natural",
      traits: {
        gender: ["female"],
        age: ["young_adult"],
        ethnicity: ["west_african"],
        skinTone: ["deep"],
        eyeShape: ["almond"],
        eyeColor: ["brown"],
        hairStyle: ["braids"],
        hairColor: ["black"],
        faceFeatures: ["cheekbones", "full_lips"],
        build: ["curvy"],
        height: ["average"],
        style: ["afro_modern"],
        accessories: ["jewelry"],
      },
      brief: "Gold hoop earrings, glossy natural makeup, a bright wax-print co-ord set and white sneakers.",
    },
  },
  {
    id: "tech-reviewer",
    name: "Tech reviewer",
    tagline: "Clean, smart, trustworthy",
    design: {
      species: "human",
      level: "natural",
      traits: {
        gender: ["male"],
        age: ["adult"],
        ethnicity: ["south_asian"],
        skinTone: ["brown"],
        eyeColor: ["dark"],
        hairStyle: ["short"],
        hairColor: ["black"],
        facialHair: ["stubble"],
        build: ["athletic"],
        height: ["tall"],
        style: ["techwear"],
        accessories: ["glasses", "watch"],
      },
      brief: "",
    },
  },
  {
    id: "fitness-coach",
    name: "Fitness coach",
    tagline: "High energy, sporty, strong",
    design: {
      species: "human",
      level: "natural",
      traits: {
        gender: ["female"],
        age: ["adult"],
        ethnicity: ["latin_american"],
        skinTone: ["tan"],
        eyeColor: ["hazel"],
        hairStyle: ["ponytail"],
        hairColor: ["chestnut"],
        faceFeatures: ["dimples"],
        build: ["muscular"],
        height: ["average"],
        style: ["sporty"],
      },
      brief: "Matching sage-green sports bra and leggings, chunky white trainers, a confident grin.",
    },
  },
  {
    id: "runway-oddity",
    name: "Runway oddity",
    tagline: "Editorial, memorable, a little strange",
    design: {
      species: "human",
      level: "bold",
      traits: {
        gender: ["male"],
        age: ["adult"],
        ethnicity: ["middle_eastern"],
        skinTone: ["olive"],
        hairStyle: ["bowl"],
        hairColor: ["black"],
        facialHair: ["horseshoe"],
        distinctive: ["braces"],
        build: ["bodybuilder"],
        height: ["tall"],
        style: ["goth"],
      },
      brief:
        "Black leather vest over a black shirt with rolled sleeves, emerald velvet flared trousers, black heeled boots.",
    },
  },
  {
    id: "silver-style",
    name: "Silver style icon",
    tagline: "Older, elegant, quietly rich",
    design: {
      species: "human",
      level: "natural",
      traits: {
        gender: ["female"],
        age: ["senior"],
        ethnicity: ["east_asian"],
        skinTone: ["light"],
        hairStyle: ["bob"],
        hairColor: ["grey"],
        build: ["slim"],
        style: ["luxury"],
        accessories: ["sunglasses"],
      },
      brief: "Camel wool coat, cream knit, wide trousers, red lipstick.",
    },
  },
  {
    id: "capy-chill",
    name: "Chill capybara",
    tagline: "A mascot that never stresses",
    design: {
      species: "capybara",
      level: "bold",
      traits: {
        gender: ["male"],
        build: ["heavy"],
        height: ["petite"],
        style: ["streetwear"],
        accessories: ["headphones"],
      },
      brief: "Oversized orange hoodie, bucket hat, a sleepy relaxed face.",
    },
  },
];
