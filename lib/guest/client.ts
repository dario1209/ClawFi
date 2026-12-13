/** Asks the server to send a guest account its starting funds. Resolves when none are needed or they are on the way. */
export async function requestGuestFunds(address: string): Promise<void> {
  const response = await fetch("/api/guest/fund", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  if (!response.ok) throw new Error(`funding request failed with status ${response.status}`);
}
