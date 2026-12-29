import { describe, expect, it } from "vite-plus/test";

import { siteAddressOf } from "./siteAddress";

describe("siteAddressOf", () => {
  it("reads the address common servers print, and no other", () => {
    expect(
      siteAddressOf("  Local:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\r\n"),
    ).toBe("http://localhost:5173/");
    expect(siteAddressOf(" * Running on http://127.0.0.1:5000\r\nPress CTRL+C")).toBe(
      "http://127.0.0.1:5000",
    );
    expect(siteAddressOf("Serving at http://0.0.0.0:8000/ ...")).toBe("http://localhost:8000/");
    expect(siteAddressOf("npm notice https://github.com/npm/cli")).toBeNull();
    expect(siteAddressOf("> npm run dev")).toBeNull();
  });
});
