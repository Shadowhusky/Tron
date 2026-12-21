/** What Tron can look like, and which pictures show it. */
export const LOOKS = [
  { theme: "system", label: "System", pictures: ["light", "dark"] },
  { theme: "light", label: "Light", pictures: ["light"] },
  { theme: "dark", label: "Dark", pictures: ["dark"] },
  { theme: "modern", label: "Colour", pictures: ["colour"] },
] as const;

export type Picture = (typeof LOOKS)[number]["pictures"][number];
