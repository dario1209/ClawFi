// The slice of each contract that the play flow calls. Kept in step with contracts/contracts by hand.

export const REGISTRY_ABI = [
  "function registerAgent() returns (uint256 agentId)",
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event AgentRegistered(uint256 indexed agentId, address indexed owner)",
] as const;

export const COIN_ABI = [
  "function claim()",
  "function lastClaim(address account) view returns (uint256)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
] as const;

export const ARENA_ABI = [
  "function createMatch(uint8 machineId, uint256 agentId, bytes32 wager, bytes inputProof) returns (uint256 matchId)",
  "function joinMatch(uint256 matchId, uint256 agentId, bytes32 wager, bytes inputProof)",
  "function commitMove(uint256 matchId, uint256 agentId, bytes32 slot, bytes32 grip, bytes32 precision, bytes inputProof)",
  "function settle(uint256 matchId)",
  "function finalize(uint256 matchId, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function cancel(uint256 matchId)",
  "function matchInfo(uint256 matchId) view returns (uint8 machineId, uint8 status, uint48 deadline, uint256 agentA, uint256 agentB, bool committedA, bool committedB)",
  "function matchHandles(uint256 matchId) view returns (bytes32 stakeA, bytes32 stakeB, bytes32 outcome, bytes32 capturedSlot, bytes32 rollA, bytes32 rollB)",
  "event MatchCreated(uint256 indexed matchId, uint8 indexed machineId, uint256 indexed agentA)",
  "event MatchJoined(uint256 indexed matchId, uint256 indexed agentB)",
  "event MatchSettled(uint256 indexed matchId, uint256 indexed winnerAgentId, uint8 capturedSlot)",
] as const;
