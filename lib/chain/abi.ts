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
] as const;
