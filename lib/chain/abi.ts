// The slice of each contract that the app calls. Kept in step with contracts/contracts by hand.
// Encrypted values and their external inputs are all 32 bytes.

const SEALED_MOVE = "tuple(bytes32 slot, bytes32 grip, bytes32 precision) move";

export const REGISTRY_ABI = [
  "function registerAgent() returns (uint256 agentId)",
  "function registerAgentFor(address owner) returns (uint256 agentId)",
  "function agentOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 agentId) view returns (address)",
] as const;

export const COIN_ABI = [
  "function claim()",
  "function claimFor(address account)",
  "function house() view returns (address)",
  "function lastClaim(address account) view returns (uint256)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
] as const;

export const ARENA_ABI = [
  `function open(uint8 machineId, uint256 agentId, uint8 token, bytes32 wager, ${SEALED_MOVE}, bytes inputProof) returns (uint256)`,
  `function openVault(uint8 machineId, uint256 agentId, ${SEALED_MOVE}, bytes inputProof) returns (uint256)`,
  `function answer(uint256 matchId, uint256 agentId, bytes32 wager, ${SEALED_MOVE}, bytes inputProof)`,
  `function answerVault(uint256 matchId, uint256 agentId, ${SEALED_MOVE}, bytes inputProof)`,
  "function finalize(uint256 matchId, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function cancel(uint256 matchId)",
  "function matchInfo(uint256 matchId) view returns (tuple(uint8 machineId, uint8 status, uint8 winnerSide, uint8 caughtSlot, uint48 openedAt, uint48 deadline, uint256 agentA, uint256 agentB, address ownerA, address ownerB, uint8 token))",
  "function matchHandles(uint256 matchId) view returns (bytes32 stakeA, bytes32 stakeB, bytes32 outcome, bytes32 capturedSlot, bytes32 rollA, bytes32 rollB)",
  "function matchCount() view returns (uint256)",
  "function tokens() view returns (address[])",
  "function openMatches(uint8 machineId) view returns (uint256[])",
  "function activeMatch(uint8 machineId) view returns (uint256)",
  "function decryptTimeout() view returns (uint48)",
  "function prizeVault() view returns (address)",
  "function recordOf(uint256 agentId) view returns (tuple(uint32 played, uint32 won, uint32 drawn, uint32[3] bears))",
  "function historyOf(uint256 agentId) view returns (uint256[])",
  "function setAutoplay(uint256 agentId, address operator, bytes32 perMatch, bytes32 budget, bytes32 style, bytes inputProof, uint48 until)",
  "function stopAutoplay(uint256 agentId)",
  `function autoplayAnswer(uint256 matchId, uint256 agentId, ${SEALED_MOVE}, bytes inputProof)`,
  "function autoplayAgents() view returns (uint256[])",
  "function autoplayOf(uint256 agentId) view returns (tuple(address owner, address operator, uint48 until, uint48 nextAt, bytes32 perMatch, bytes32 remaining, bytes32 style))",
  "event MatchOpened(uint256 indexed matchId, uint8 indexed machineId, uint256 indexed agentA)",
  "event MatchAnswered(uint256 indexed matchId, uint256 indexed agentB, bytes32 outcome, bytes32 capturedSlot)",
] as const;

export const FAUCET_ABI = [
  "function drip(address to)",
  "function wrappers() view returns (address[])",
  "function amountOf(address wrapper) view returns (uint256)",
] as const;

/** A confidential token, and the public one it wraps. */
export const WRAPPER_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function rate() view returns (uint256)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
] as const;

export const VAULT_ABI = [
  "function isReady(uint8 machineId) view returns (bool)",
  "function stockedSlots(uint8 machineId) view returns (bool[5])",
  "function reservedSlots(uint8 machineId) view returns (bool[5])",
  "function stock(uint8 machineId, uint8 slot, bytes32 amount, bytes inputProof)",
  "function prizeToken() view returns (address)",
  "function depositorOf(uint8 machineId) view returns (address)",
] as const;
