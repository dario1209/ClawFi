/** Asks the server to set up a guest account: funds, starter coins and an agent. Resolves once they are on the way. */
export async function requestGuestSetup(address: string): Promise<void> {
  const response = await fetch("/api/guest/welcome", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  if (!response.ok) throw new Error(`setup request failed with status ${response.status}`);
}
