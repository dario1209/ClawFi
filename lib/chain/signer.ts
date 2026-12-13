import { NonceManager, type TransactionRequest, type TransactionResponse } from "ethers";

/**
 * A signer that several pieces of work can send from at once. Sends go out one at a time, so each gets its own
 * place in line, and a send that fails never leaves a gap behind it. Waiting for confirmations is not queued.
 */
export class QueuedSigner extends NonceManager {
  #tail: Promise<unknown> = Promise.resolve();

  override sendTransaction(tx: TransactionRequest): Promise<TransactionResponse> {
    const sent = this.#tail.then(async () => {
      try {
        return await super.sendTransaction(tx);
      } catch (error) {
        this.reset();
        throw error;
      }
    });
    this.#tail = sent.catch(() => undefined);
    return sent;
  }
}
