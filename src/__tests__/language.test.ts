import { afterEach, describe, expect, it, vi } from "vitest";
import { languageOf, setLanguage } from "../../shared/language.cjs";

const MAC = new Set(["en_GB.UTF-8", "en_US.UTF-8", "zh_CN.UTF-8", "zh_HK.UTF-8", "fr_FR.UTF-8"]);
const known = (language: string) => MAC.has(language);

describe("languageOf", () => {
  it.each([
    ["en-GB", "en_GB.UTF-8"],
    ["zh_CN\n", "zh_CN.UTF-8"],
    ["zh-Hans-CN", "zh_CN.UTF-8"],
    ["zh-Hant_HK", "zh_HK.UTF-8"],
    ["fr_FR@currency=EUR", "fr_FR.UTF-8"],
    ["en_CN", "en_US.UTF-8"],
    ["en", "en_US.UTF-8"],
    ["", "en_US.UTF-8"],
  ])("%j is %s", (region, language) => expect(languageOf(region, known)).toBe(language));
});

describe("setLanguage", () => {
  afterEach(() => vi.unstubAllEnvs());
  const without = () => ["LANG", "LC_ALL", "LC_CTYPE"].forEach((name) => vi.stubEnv(name, undefined));

  it.skipIf(process.platform === "win32")("gives a process without a language one with UTF-8", () => {
    without();
    setLanguage("en-GB");
    if (process.platform === "darwin") expect(process.env.LANG).toBe("en_GB.UTF-8");
    else expect([undefined, "C.UTF-8"]).toContain(process.env.LANG);
  });

  it("leaves alone what somebody has set", () => {
    without();
    vi.stubEnv("LC_CTYPE", "ja_JP.eucJP");
    setLanguage("en-GB");
    expect(process.env.LANG).toBeUndefined();
  });
});
