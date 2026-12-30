/**
 * Nash brand mark — an architectural geometric "N" formed by two equilibrium
 * pillars joined by a precision diagonal bridge. Used in the header
 * (Logo.astro) and social OG cards (og/_card.ts).
 */
export const logo = {
  width: 64,
  height: 64,
  paths: [
    // Left vertical pillar with angled crown cut
    "M11 10H22L42 40V10H53V54H42L22 24V54H11V10Z",
    // Subtle equilibrium accent diamond at upper-left notch / bridge mark
    "M42 10H53V18L42 10Z",
  ],
};
