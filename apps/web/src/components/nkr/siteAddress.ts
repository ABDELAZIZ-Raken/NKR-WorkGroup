// NKR WorkGroup: the address a site prints in its terminal when it starts.

// Terminal styling, which can sit inside an address.
const STYLING = /\u001b\[[0-9;?]*[A-Za-z]/g;
const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}(?:\/[\w./-]*)?/i;

export function siteAddressOf(output: string): string | null {
  const found = LOCAL.exec(output.replace(STYLING, ""))?.[0];
  // A site open to every address is reached on this computer's own.
  return found?.replace(/0\.0\.0\.0|\[::1?\]/, "localhost") ?? null;
}
