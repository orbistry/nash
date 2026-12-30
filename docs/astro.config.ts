import { readFileSync } from "node:fs";
import cloudflare from "@astrojs/cloudflare";
import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import nimbus, {
  defineConfig as defineNimbusConfig,
} from "@cloudflare/nimbus-docs";
import { tableScroll } from "@cloudflare/nimbus-docs/markdown";

const rawNashGrammar = JSON.parse(
  readFileSync(new URL("./src/grammars/nash.tmLanguage.json", import.meta.url), "utf8"),
);
const nashLanguage = {
  ...rawNashGrammar,
  name: "nash",
  aliases: ["Nash"],
};

const rawUplcGrammar = JSON.parse(
  readFileSync(new URL("./src/grammars/uplc.tmLanguage.json", import.meta.url), "utf8"),
);
const uplcLanguage = {
  ...rawUplcGrammar,
  name: "uplc",
  aliases: ["UPLC"],
};

const rawBloodGrammar = JSON.parse(
  readFileSync(new URL("./src/grammars/blood.tmLanguage.json", import.meta.url), "utf8"),
);
const bloodLanguage = {
  ...rawBloodGrammar,
  name: "blood",
  aliases: ["Blood"],
};

const nimbusConfig = defineNimbusConfig({
  site: "https://nash-script.dev",
  title: "Nash",
  description: "Statically typed smart-contract language and data-oriented UPLC 1.2 virtual machine.",
  locale: "en",
  homeLabel: "Docs",
  github: "https://github.com/orbistry/nash",
  editPattern: "https://github.com/orbistry/nash/edit/main/docs/{path}",
  socialImageAlt: "Nash — smart-contract language and UPLC 1.2 virtual machine",
  rendering: {
    default: "request",
  },
  agents: {
    mcp: true,
  },
  head: [
    { tag: "meta", attrs: { name: "theme-color", content: "#090909" } },
  ],
  sidebar: {
    items: [
      {
        label: "Get Started",
        items: [
          "getting-started/installation",
          "getting-started/quickstart",
          "getting-started/project-layout",
        ],
      },
      {
        label: "Language",
        items: [
          "language/syntax-and-types",
          "language/failure-and-effects",
          "language/data-and-decoding",
          "language/queries-and-fusion",
          "language/scripts-and-constants",
        ],
      },
      {
        label: "Standard Library",
        items: [
          "stdlib/overview",
          "stdlib/crypto",
          "stdlib/cardano",
        ],
      },
      {
        label: "Compiler & Tooling",
        items: [
          "tooling/cli",
          "tooling/testing-and-fuzzing",
          "tooling/packages",
          "tooling/optimizer",
        ],
      },
      {
        label: "UPLC VM",
        items: [
          "uplc-vm/architecture",
          "uplc-vm/spec-and-cost-models",
        ],
      },
      "benchmarks",
    ],
  },
});

export default defineConfig({
  output: "server",
  adapter: cloudflare({
    prerenderEnvironment: "node",
    imageService: "compile",
  }),
  session: false,
  markdown: {
    shikiConfig: {
      langs: [nashLanguage, uplcLanguage, bloodLanguage],
    },
  },
  vite: {
    plugins: [tailwindcss()],
  },
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  integrations: [
    nimbus(nimbusConfig, {
      rules: {
        "nimbus/frontmatter-shape": "error",
        "nimbus/internal-link": "error",
      },
      markdown: {
        hastPlugins: [tableScroll()],
        features: { headingAttributes: true },
      },
    }),
  ],
});
