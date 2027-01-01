export interface SiteConfig {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  defaultLocale: string;
  themeColor: string;
  cardTheme: {
    surface: string;
    surfaceAlt: string;
    ink: string;
    muted: string;
    accent: string;
    secondary: string;
    rule: string;
  };
  shareHashtag: string;
}

/**
 * Brand, theme, OG, and social card settings live in your web app — never in world.json.
 * Customize these tokens freely for your game's visual identity.
 */
export const SITE_CONFIG: SiteConfig = {
  slug: "my-world",
  title: "Starter World",
  shortTitle: "Starter World",
  description: "Interactive fiction powered by ZeroStory.",
  defaultLocale: "en",
  themeColor: "#f5f1e8",
  cardTheme: {
    surface: "#fbf8f1",
    surfaceAlt: "#ece5d8",
    ink: "#1e242b",
    muted: "#5a6470",
    accent: "#0f6b6e",
    secondary: "#b45309",
    rule: "#dcd3c2",
  },
  shareHashtag: "#ZeroStory",
};
