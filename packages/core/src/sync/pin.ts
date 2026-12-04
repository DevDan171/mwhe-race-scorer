const PIN_PREFIX = "mwhe-station-pin:";

/** SHA-256 of the PIN. The PIN itself is not stored. */
export async function hashAdminPin(pin: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${PIN_PREFIX}${pin}`),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function adminPinOk(pin: string, hash: string | null): Promise<boolean> {
  if (!hash) return false;
  return (await hashAdminPin(pin.trim())) === hash;
}
