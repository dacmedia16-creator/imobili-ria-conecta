import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROBOTS_ALLOW } from "@/lib/seo-publico";

// Logo novo do UniHub (t_692b3d97): ícone do app, favicon e prévia de link apontam para arquivos
// que existem em public/, com os tamanhos certos, e a prévia usa URL absoluta.
const raiz = resolve(__dirname, "../..");
const publico = (p: string) => resolve(raiz, "public", p.replace(/^\//, ""));

function tamanhoPng(caminho: string) {
  const b = readFileSync(caminho);
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("logo UniHub", () => {
  it("manifest aponta para os ícones novos 192 e 512, que existem", () => {
    const m = JSON.parse(readFileSync(publico("manifest.webmanifest"), "utf8"));
    for (const icon of m.icons) {
      expect(icon.src).toMatch(/^\/unihub-pwa-(192|512)\.png$/);
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(tamanhoPng(publico(icon.src))).toEqual({ w, h });
    }
  });

  it("favicon, apple-touch-icon e prévia de link existem com os tamanhos certos", () => {
    expect(existsSync(publico("favicon.ico"))).toBe(true);
    expect(existsSync(publico("unihub-favicon.svg"))).toBe(true);
    expect(tamanhoPng(publico("unihub-favicon-32.png"))).toEqual({ w: 32, h: 32 });
    expect(tamanhoPng(publico("unihub-apple-touch-icon-180.png"))).toEqual({ w: 180, h: 180 });
    expect(tamanhoPng(publico("unihub-previa-link-1200x630.png"))).toEqual({ w: 1200, h: 630 });
  });

  it("head usa og:image/twitter:image absolutos e os ícones novos", () => {
    const root = readFileSync(resolve(raiz, "src/routes/__root.tsx"), "utf8");
    expect(root).toContain("const OG_IMAGE_URL = `${APP_ORIGIN}/unihub-previa-link-1200x630.png`;");
    expect(root).toContain('property: "og:image", content: OG_IMAGE_URL');
    expect(root).toContain('name: "twitter:image", content: OG_IMAGE_URL');
    expect(root).toContain('href: "/unihub-apple-touch-icon-180.png"');
    expect(root).not.toMatch(/"\/(favicon-32|apple-touch-icon|pwa-192|pwa-512|og-image)\.png"/);
  });

  it("robots libera os arquivos novos e não cita os antigos", () => {
    expect(ROBOTS_ALLOW).toContain("/unihub-previa-link-1200x630.png");
    expect(ROBOTS_ALLOW).toContain("/favicon.ico");
    expect(ROBOTS_ALLOW).not.toContain("/og-image.png");
  });
});
