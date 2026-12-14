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

export const CATCHER_ABI = [
  "function money() view returns (address)",
  "function feeToken() view returns (address)",
  "function clawFee() view returns (uint256)",
  "function nextClawFee() view returns (uint256)",
  "function caseClawFee(uint256 bearId) view returns (uint256)",
  "function positionTypes() view returns (tuple(address adapter, bool open)[])",
  "function setClaw(uint8 maxRisk, bytes32 percent, bytes32 amount, bytes inputProof, uint256 maxFee) returns (uint256)",
  "function withdrawClaw(uint256 clawId)",
  "function deposit(uint8 positionType, uint256 positionId, bytes32 minimum, bytes inputProof) returns (uint256)",
  "function continueArrival(uint256 bearId)",
  "function openDrawer(uint256 bearId, uint8 drawer)",
  "function enterCase(uint256 bearId, bytes32 percent, bytes32 amount, bytes inputProof) returns (uint256)",
  "function closeCase(uint256 bearId)",
  "function settle(uint256 matchId, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function cancelComparison(uint256 matchId)",
  "function pendingMatch() view returns (uint256)",
  "function entered(uint256 bearId, address player) view returns (bool)",
  "function clueOf(uint256 bearId, address player, uint8 drawer) view returns (bytes32)",
  "function caseClaws(uint256 bearId) view returns (uint256[])",
  "function waitingClaws() view returns (uint256[])",
  "function waitingBears() view returns (uint256[5])",
  "function clawsOf(address player) view returns (uint256[])",
  "function depositsOf(address depositor) view returns (uint256[])",
  "function caughtBy(address buyer) view returns (uint256[])",
  "function clawOf(uint256 clawId) view returns (tuple(address owner, uint48 expiresAt, bool held, uint8 maxRisk, uint8 types, uint256 bearId, uint256 matchId, bytes32 percent, bytes32 money))",
  "function bearOf(uint256 bearId) view returns (tuple(address depositor, uint8 positionType, uint8 color, uint8 risk, uint8 status, uint48 arrivedAt, uint64 worth, uint48 closesAt, uint256 matchId, uint256 positionId, uint256 clawId, bytes32 minimum, bytes32 price))",
  "function comparisonOf(uint256 matchId) view returns (tuple(uint256 bearId, uint64 worth, uint48 deadline, bytes32 winner, uint256[] clawIds))",
  "event ClawSet(uint256 indexed clawId, address indexed owner, uint8 maxRisk, uint48 expiresAt)",
  "event BearArrived(uint256 indexed bearId, address indexed depositor, uint8 color, uint8 positionType, uint256 positionId, uint256 worth, uint8 risk)",
  "event Compared(uint256 indexed matchId, uint256 indexed bearId, uint256 claws, bytes32 winner)",
  "event Caught(uint256 indexed matchId, uint256 indexed bearId, uint256 indexed clawId, address buyer)",
  "event Missed(uint256 indexed matchId, uint256 indexed bearId)",
] as const;

export const ADAPTER_ABI = [
  "function loans() view returns (address)",
  "function assess(uint256 positionId) view returns (uint256 worth, uint8 risk, uint16 roomBps)",
] as const;

/** The test-network loan position. */
export const LOAN_ABI = [
  "function collateralToken() view returns (address)",
  "function open(uint128 collateral, uint128 debt, uint32 lockSeconds) returns (uint256)",
  "function repay(uint256 id, uint128 amount)",
  "function withdraw(uint256 id)",
  "function loanOf(uint256 id) view returns (tuple(uint128 collateral, uint128 debt, uint48 unlockAt, bool liquidated))",
  "function ownerOf(uint256 id) view returns (address)",
  "function setApprovalForAll(address operator, bool approved)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "event Opened(uint256 indexed id, address indexed owner, uint128 collateral, uint128 debt, uint48 unlockAt)",
] as const;

/** A public test token anyone may mint. */
export const TEST_TOKEN_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
] as const;

/** A confidential token that wraps a public one. */
export const MONEY_ABI = [
  "function underlying() view returns (address)",
  "function wrap(address to, uint256 amount)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
] as const;

export const BLIND_CLAW_ABI = [
  "function tokens() view returns (address[], uint64[])",
  "function matchCount() view returns (uint256)",
  "function decryptTimeout() view returns (uint48)",
  "function openMatches(uint8 token) view returns (uint256[])",
  "function matchesOf(address player) view returns (uint256[])",
  "function matchInfo(uint256 matchId) view returns (address ownerA, address ownerB, uint8 token, uint8 status, uint48 deadline, uint8 takenA, uint8 takenB)",
  "function takenHandles(uint256 matchId) view returns (bytes32 takenA, bytes32 takenB)",
  "function open(uint8 token, bytes32[5] grip, bytes inputProof) returns (uint256)",
  "function answer(uint256 matchId, bytes32[5] grip, bytes inputProof)",
  "function finalize(uint256 matchId, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function cancel(uint256 matchId)",
  "event Opened(uint256 indexed matchId, address indexed player, uint8 indexed token)",
];
