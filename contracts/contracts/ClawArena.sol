// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IAgentRegistry} from "./interfaces/IAgentRegistry.sol";
import {IPrizeVault} from "./interfaces/IPrizeVault.sol";

/// @title ClawArena
/// @notice The shared engine behind every ClawFi claw machine. Two agents secretly pick a bear and
///         split a fixed budget between grip and precision. Everything is computed on encrypted values
///         with Zama's FHEVM. Only the winner and the captured bear are decrypted publicly, and the
///         payout is released only against a verified decryption proof.
///
///         A match takes one transaction from each side. The first player posts a sealed challenge: their stake and
///         their move together. The second answers it with theirs, and the same transaction computes the result.
///
///         Wager machines take CLAW or any of the other confidential tokens listed at deployment; both sides of a
///         match play in the token its challenger chose. Vault machines and autoplay take CLAW only.
///
///         Wager machine ("Pot"): each player secretly picks a wager. The pot is twice the smaller wager
///         and each player's excess is returned privately, so neither amount is ever revealed.
///
///         Vault machine ("Sponsored"): each player pays a fixed entry fee and the winner is paid the position
///         PrizeVault holds behind the bear they captured. The match opens only when all five bears are stocked,
///         and one match per machine is in play at a time so two matches can never capture the same stocked bear.
///         Entry fees always go to PrizeVault, which splits them. A draw or an empty claw leaves the bears in place.
///
///         Autoplay: an owner may let a server answer Wager challenges for their agent while they are away, within
///         an encrypted per-match wager and an encrypted total the contract enforces.
///
/// @dev Resolution, for each agent:
///      - the move is sanitised without branching: a move that breaks the rules becomes grip 0, precision 0;
///      - the grab succeeds if an encrypted roll in [0, 128) is below grip minus the bear's tier penalty,
///        scaled from the 0-100 grip range to the 0-128 roll range;
///      - if both agents aim at the same bear, the higher precision grabs first (a third encrypted draw
///        breaks ties) and the other can only take the bear if the first grab failed;
///      - the higher tier captured wins; equal tiers, or no capture, is a draw.
contract ClawArena is ZamaEthereumConfig, Ownable, ReentrancyGuard {
    // ───────────────────────────── Types ─────────────────────────────

    enum PrizeType {
        Pot,
        Vault
    }

    enum Status {
        None,
        Open, // a sealed challenge waiting for an opponent
        Resolving, // answered and computed, waiting for the verified decryption
        Settled,
        Cancelled
    }

    enum CancelReason {
        Withdrawn, // creator took back an unanswered challenge
        DecryptTimeout // the decryption did not come back in time
    }

    enum Side {
        A,
        B
    }

    uint8 public constant SLOTS = 5;
    uint8 public constant BUDGET = 100;
    /// @dev Rolls are drawn in [0, ROLL_BOUND). FHE random bounds must be a power of two.
    uint8 public constant ROLL_BOUND = 128;
    /// @dev The least time between two autoplay matches of one agent, so a budget is never spent in a rush.
    uint48 public constant AUTOPLAY_GAP = 2 minutes;

    struct Machine {
        PrizeType prizeType;
        bool exists;
        uint64 entryFee; // Vault machines only, in the stake token's base units
        uint8[5] penalty; // grip penalty per slot
        uint8[5] tier; // 0 Common, 1 Rare, 2 Legendary
    }

    struct Move {
        euint8 slot;
        euint8 grip;
        euint8 precision;
    }

    /// @notice A move as it arrives: three encrypted values covered by one input proof.
    struct SealedMove {
        externalEuint8 slot;
        externalEuint8 grip;
        externalEuint8 precision;
    }

    struct Match {
        uint8 machineId;
        Status status;
        uint8 winnerSide; // once settled: 0 draw, 1 A, 2 B
        uint8 caughtSlot; // once settled: the bear the winner caught, or 0
        uint48 openedAt;
        uint48 deadline; // for the decryption, once resolving
        uint8 token; // what is wagered: an index into `tokens()`, 0 for CLAW
        uint256 agentA;
        uint256 agentB;
        address ownerA;
        address ownerB;
        euint64 stakeA;
        euint64 stakeB;
        Move moveA;
        Move moveB;
        euint8 outcome; // 0 draw, 1 A wins, 2 B wins
        euint8 capturedSlot;
        euint8 rollA;
        euint8 rollB;
    }

    /// @notice The public facts of a match.
    struct MatchView {
        uint8 machineId;
        Status status;
        uint8 winnerSide;
        uint8 caughtSlot;
        uint48 openedAt;
        uint48 deadline;
        uint256 agentA;
        uint256 agentB;
        address ownerA;
        address ownerB;
        uint8 token;
    }

    /// @notice An agent's settled matches, counted from public results only.
    struct Record {
        uint32 played;
        uint32 won;
        uint32 drawn;
        uint32[3] bears; // caught, by tier
    }

    struct Autoplay {
        address owner;
        address operator;
        uint48 until;
        uint48 nextAt; // the earliest the next autoplay match may be answered
        euint64 perMatch;
        euint64 remaining;
        euint8 style;
    }

    // ──────────────────────────── Storage ────────────────────────────

    IAgentRegistry public immutable registry;
    IERC7984 public immutable stakeToken;
    uint48 public immutable decryptTimeout;
    /// @dev CLAW first, then the other tokens that can be wagered. Fixed at deployment.
    IERC7984[] private _tokens;

    /// @notice The Sponsored machines' treasury. Set once by the owner after PrizeVault is deployed.
    IPrizeVault public prizeVault;
    /// @notice The answered match holding a Vault machine, or 0. Pot machines never use it.
    mapping(uint8 machineId => uint256 matchId) public activeMatch;

    uint8 public machineCount;
    uint256 public matchCount;
    mapping(uint8 machineId => Machine machine) private _machines;
    mapping(uint256 matchId => Match record) private _matches;

    mapping(uint8 machineId => uint256[] matchIds) private _open;
    mapping(uint256 matchId => uint256 index) private _openIndex;
    mapping(uint256 agentId => Record record) private _records;
    mapping(uint256 agentId => uint256[] matchIds) private _history;
    mapping(uint256 agentId => Autoplay autoplay) private _autoplay;
    uint256[] private _autoplaying;
    mapping(uint256 agentId => uint256 position) private _autoplayPosition; // 1-based, 0 when off

    // ───────────────────────────── Events ────────────────────────────

    event MachineAdded(uint8 indexed machineId, PrizeType prizeType);
    event MatchOpened(uint256 indexed matchId, uint8 indexed machineId, uint256 indexed agentA);
    /// @dev Carries the two handles to decrypt, so a client needs no further read.
    event MatchAnswered(uint256 indexed matchId, uint256 indexed agentB, bytes32 outcome, bytes32 capturedSlot);
    event MatchSettled(uint256 indexed matchId, uint256 indexed winnerAgentId, uint8 capturedSlot);
    event MatchCancelled(uint256 indexed matchId, CancelReason reason);
    event DrawDisclosed(uint256 indexed matchId, uint256 indexed agentId);
    event AutoplaySet(uint256 indexed agentId, address indexed operator, uint48 until);
    event AutoplayStopped(uint256 indexed agentId);

    // ───────────────────────────── Errors ────────────────────────────

    error UnknownToken(uint8 token);
    error ClawOnly(uint8 token);
    error UnknownMachine(uint8 machineId);
    error PrizeTypeNotSupported(PrizeType prizeType);
    error WrongPrizeType(uint8 machineId);
    error PrizeVaultNotSet();
    error PrizeVaultAlreadySet();
    error InvalidPrizeVault();
    error MachineNotStocked(uint8 machineId);
    error MachineBusy(uint8 machineId, uint256 matchId);
    error SameOwner();
    error InvalidMachineConfig();
    error NotAuthorized(uint256 agentId, address caller);
    error UnknownMatch(uint256 matchId);
    error WrongStatus(Status status);
    error SameAgent();
    error NotInMatch(uint256 agentId);
    error NoAutoplay(uint256 agentId);
    error AutoplayTooSoon(uint48 nextAt);
    error TooEarly(uint48 deadline);
    error NotCreator();

    // ─────────────────────────── Constructor ─────────────────────────

    /// @param otherTokens Confidential tokens that can be wagered besides CLAW. A player lets the arena move one
    ///        by naming it as operator on that token; CLAW needs no such step.
    constructor(
        IAgentRegistry registry_,
        IERC7984 stakeToken_,
        IERC7984[] memory otherTokens,
        uint48 decryptTimeout_
    ) Ownable(msg.sender) {
        registry = registry_;
        stakeToken = stakeToken_;
        decryptTimeout = decryptTimeout_;
        _tokens.push(stakeToken_);
        for (uint256 i = 0; i < otherTokens.length; i++) {
            _tokens.push(otherTokens[i]);
        }
    }

    /// @notice What can be wagered, CLAW first. A match names one by its position here.
    function tokens() external view returns (IERC7984[] memory) {
        return _tokens;
    }

    // ───────────────────────────── Machines ──────────────────────────

    /// @notice Sets the PrizeVault once. The vault must be bound to this arena. Configuration only.
    function setPrizeVault(IPrizeVault vault) external onlyOwner {
        if (address(prizeVault) != address(0)) revert PrizeVaultAlreadySet();
        if (address(vault) == address(0) || vault.arena() != address(this)) revert InvalidPrizeVault();
        prizeVault = vault;
    }

    /// @notice Adds a Wager (Pot) machine. Configuration only: the owner has no path to player funds.
    ///         Vault machines are added with `addVaultMachine`.
    function addMachine(
        PrizeType prizeType,
        uint8[5] calldata penalty,
        uint8[5] calldata tier
    ) external onlyOwner returns (uint8 machineId) {
        if (prizeType != PrizeType.Pot) revert PrizeTypeNotSupported(prizeType);
        machineId = _addMachine(prizeType, penalty, tier, 0);
    }

    /// @notice Adds a Sponsored (Vault) machine. `depositor` stocks its bears in PrizeVault and receives the
    ///         depositor share of its fees. The fee is charged to each player once per match.
    function addVaultMachine(
        uint8[5] calldata penalty,
        uint8[5] calldata tier,
        uint64 entryFee,
        address depositor
    ) external onlyOwner returns (uint8 machineId) {
        if (address(prizeVault) == address(0)) revert PrizeVaultNotSet();
        machineId = _addMachine(PrizeType.Vault, penalty, tier, entryFee);
        prizeVault.register(machineId, depositor);
    }

    function _addMachine(
        PrizeType prizeType,
        uint8[5] calldata penalty,
        uint8[5] calldata tier,
        uint64 entryFee
    ) private returns (uint8 machineId) {
        for (uint256 i = 0; i < SLOTS; i++) {
            if (penalty[i] > BUDGET || tier[i] > 2) revert InvalidMachineConfig();
        }
        machineId = machineCount++;
        Machine storage m = _machines[machineId];
        m.prizeType = prizeType;
        m.exists = true;
        m.entryFee = entryFee;
        m.penalty = penalty;
        m.tier = tier;
        emit MachineAdded(machineId, prizeType);
    }

    function machineOf(uint8 machineId) external view returns (PrizeType, uint8[5] memory, uint8[5] memory) {
        Machine storage m = _machine(machineId);
        return (m.prizeType, m.penalty, m.tier);
    }

    /// @notice The entry fee of a Vault machine. Always 0 for Pot machines, which take a wager instead.
    function entryFeeOf(uint8 machineId) external view returns (uint64) {
        return _machine(machineId).entryFee;
    }

    // ─────────────────────────── Match lifecycle ─────────────────────
    // Stakes are pulled from the agent's owner. The amount that actually moved is stored, not the amount
    // requested, because an ERC-7984 transfer moves 0 when the balance is too low instead of reverting.

    /// @notice Posts a Wager challenge: an encrypted wager and an encrypted move, in one transaction.
    ///         `token` is the position in `tokens()` of what both sides will wager.
    function open(
        uint8 machineId,
        uint256 agentId,
        uint8 token,
        externalEuint64 wager,
        SealedMove calldata move,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 matchId) {
        if (_machine(machineId).prizeType != PrizeType.Pot) revert WrongPrizeType(machineId);
        if (token >= _tokens.length) revert UnknownToken(token);
        address owner = _requireAuthorized(agentId);
        euint64 stake = _escrow(token, owner, FHE.fromExternal(wager, inputProof));
        matchId = _post(machineId, agentId, owner, stake, _lock(move, inputProof, owner));
        _matches[matchId].token = token;
    }

    /// @notice Posts a Sponsored challenge and pays the entry fee. The machine must be fully stocked.
    function openVault(
        uint8 machineId,
        uint256 agentId,
        SealedMove calldata move,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 matchId) {
        Machine storage machine = _vaultMachine(machineId);
        if (!prizeVault.isReady(machineId)) revert MachineNotStocked(machineId);
        address owner = _requireAuthorized(agentId);
        euint64 stake = _escrow(0, owner, FHE.asEuint64(machine.entryFee));
        matchId = _post(machineId, agentId, owner, stake, _lock(move, inputProof, owner));
    }

    /// @notice Answers a Wager challenge. The result is computed and marked for decryption in the same call.
    function answer(
        uint256 matchId,
        uint256 agentId,
        externalEuint64 wager,
        SealedMove calldata move,
        bytes calldata inputProof
    ) external nonReentrant {
        Match storage m = _openMatch(matchId, agentId);
        if (_machines[m.machineId].prizeType != PrizeType.Pot) revert WrongPrizeType(m.machineId);
        address owner = _requireAuthorized(agentId);
        euint64 stake = _escrow(m.token, owner, FHE.fromExternal(wager, inputProof));
        _play(matchId, m, agentId, owner, stake, _lock(move, inputProof, owner));
    }

    /// @notice Answers a Sponsored challenge and pays the entry fee. The machine locks to this match until it is
    ///         paid out or cancelled, and the two sides must have different owners.
    function answerVault(
        uint256 matchId,
        uint256 agentId,
        SealedMove calldata move,
        bytes calldata inputProof
    ) external nonReentrant {
        Match storage m = _openMatch(matchId, agentId);
        Machine storage machine = _vaultMachine(m.machineId);
        if (!prizeVault.isReady(m.machineId)) revert MachineNotStocked(m.machineId);
        uint256 busy = activeMatch[m.machineId];
        if (busy != 0) revert MachineBusy(m.machineId, busy);
        address owner = _requireAuthorized(agentId);
        if (owner == m.ownerA) revert SameOwner();

        activeMatch[m.machineId] = matchId;
        euint64 stake = _escrow(0, owner, FHE.asEuint64(machine.entryFee));
        _play(matchId, m, agentId, owner, stake, _lock(move, inputProof, owner));
    }

    // ────────────────────────────── Autoplay ─────────────────────────

    /// @notice Lets `operator` answer Wager challenges for the agent until `until`, staking `perMatch` each time
    ///         and no more than `budget` in total. Both amounts and the playing style are encrypted. The contract
    ///         enforces the amounts: the operator chooses the moves and nothing else. Owner only.
    function setAutoplay(
        uint256 agentId,
        address operator,
        externalEuint64 perMatch,
        externalEuint64 budget,
        externalEuint8 style,
        bytes calldata inputProof,
        uint48 until
    ) external {
        address owner = registry.ownerOf(agentId);
        if (msg.sender != owner) revert NotAuthorized(agentId, msg.sender);

        Autoplay storage a = _autoplay[agentId];
        a.owner = owner;
        a.operator = operator;
        a.until = until;
        a.perMatch = FHE.fromExternal(perMatch, inputProof);
        a.remaining = FHE.fromExternal(budget, inputProof);
        a.style = FHE.fromExternal(style, inputProof);
        _share(a.perMatch, owner, operator);
        _share(a.remaining, owner, operator);
        FHE.allowThis(a.style);
        FHE.allow(a.style, owner);
        FHE.allow(a.style, operator);

        if (_autoplayPosition[agentId] == 0) {
            _autoplaying.push(agentId);
            _autoplayPosition[agentId] = _autoplaying.length;
        }
        emit AutoplaySet(agentId, operator, until);
    }

    /// @notice The off switch. Takes effect immediately. The owner or the operator may call it.
    function stopAutoplay(uint256 agentId) external {
        Autoplay storage a = _autoplay[agentId];
        if (msg.sender != registry.ownerOf(agentId) && msg.sender != a.operator) {
            revert NotAuthorized(agentId, msg.sender);
        }
        uint256 position = _autoplayPosition[agentId];
        if (position == 0) revert NoAutoplay(agentId);

        uint256 last = _autoplaying[_autoplaying.length - 1];
        _autoplaying[position - 1] = last;
        _autoplayPosition[last] = position;
        _autoplaying.pop();
        delete _autoplayPosition[agentId];
        delete _autoplay[agentId];
        emit AutoplayStopped(agentId);
    }

    /// @notice Answers a Wager challenge for an agent on autoplay. Once the budget is spent the stake is zero.
    function autoplayAnswer(
        uint256 matchId,
        uint256 agentId,
        SealedMove calldata move,
        bytes calldata inputProof
    ) external nonReentrant {
        Autoplay storage a = _autoplay[agentId];
        address owner = a.owner;
        if (msg.sender != a.operator || block.timestamp > a.until || registry.ownerOf(agentId) != owner) {
            revert NoAutoplay(agentId);
        }
        if (block.timestamp < a.nextAt) revert AutoplayTooSoon(a.nextAt);
        a.nextAt = uint48(block.timestamp) + AUTOPLAY_GAP;
        Match storage m = _openMatch(matchId, agentId);
        if (_machines[m.machineId].prizeType != PrizeType.Pot) revert WrongPrizeType(m.machineId);
        if (m.token != 0) revert ClawOnly(m.token);

        euint64 stake = _escrow(0, owner, FHE.min(a.perMatch, a.remaining));
        a.remaining = FHE.sub(a.remaining, stake);
        _share(a.remaining, owner, msg.sender);

        _play(matchId, m, agentId, owner, stake, _lock(move, inputProof, owner));
    }

    /// @notice Pays out a settled match. Anyone may submit the decryption result; it is accepted only
    ///         with a valid KMS decryption proof for exactly the handles stored at settlement.
    function finalize(
        uint256 matchId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external nonReentrant {
        Match storage m = _match(matchId);
        if (m.status != Status.Resolving) revert WrongStatus(m.status);

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(m.outcome);
        handles[1] = FHE.toBytes32(m.capturedSlot);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        (uint8 outcome, uint8 capturedSlot) = abi.decode(abiEncodedCleartexts, (uint8, uint8));
        m.status = Status.Settled;
        m.winnerSide = outcome;
        m.caughtSlot = capturedSlot;
        _remember(matchId, m, outcome, capturedSlot);
        if (_machines[m.machineId].prizeType == PrizeType.Pot) {
            _payout(m, outcome);
        } else {
            delete activeMatch[m.machineId];
            _payoutVault(m, outcome, capturedSlot);
        }

        // Now that the result is final, each owner may read their own draw privately to audit their own grab.
        // It is granted only here, so nobody learns how a match went before the verified result exists.
        FHE.allow(m.rollA, m.ownerA);
        FHE.allow(m.rollB, m.ownerB);

        uint256 winner =
            outcome == 1
                ? m.agentA
                : outcome == 2
                    ? m.agentB
                    : 0;
        emit MatchSettled(matchId, winner, capturedSlot);
    }

    /// @notice Lets one side make its own draw and move public after the match, so anyone can recompute
    ///         that side's grab. It is the caller's choice and affects only the caller's side: the
    ///         opponent's draw and move stay private. Disclosing reveals a bound on the caller's own grip.
    function discloseDraw(uint256 matchId, uint256 agentId) external {
        Match storage m = _match(matchId);
        if (m.status != Status.Settled) revert WrongStatus(m.status);
        _requireAuthorized(agentId);

        Move storage move;
        euint8 roll;
        if (agentId == m.agentA) {
            move = m.moveA;
            roll = m.rollA;
        } else if (agentId == m.agentB) {
            move = m.moveB;
            roll = m.rollB;
        } else {
            revert NotInMatch(agentId);
        }
        FHE.makePubliclyDecryptable(roll);
        FHE.makePubliclyDecryptable(move.slot);
        FHE.makePubliclyDecryptable(move.grip);
        FHE.makePubliclyDecryptable(move.precision);

        emit DrawDisclosed(matchId, agentId);
    }

    /// @notice Refunds stakes. The creator may take back an unanswered challenge at any time. If an answered
    ///         match is not finalized before the decryption deadline, either side may cancel it.
    function cancel(uint256 matchId) external nonReentrant {
        Match storage m = _match(matchId);
        CancelReason reason;

        if (m.status == Status.Open) {
            if (!registry.isAuthorized(m.agentA, msg.sender)) revert NotCreator();
            reason = CancelReason.Withdrawn;
            _unlist(m.machineId, matchId);
        } else if (m.status == Status.Resolving) {
            if (!registry.isAuthorized(m.agentA, msg.sender) && !registry.isAuthorized(m.agentB, msg.sender)) {
                revert NotInMatch(0);
            }
            if (block.timestamp <= m.deadline) revert TooEarly(m.deadline);
            reason = CancelReason.DecryptTimeout;
        } else {
            revert WrongStatus(m.status);
        }

        bool answered = m.status == Status.Resolving;
        m.status = Status.Cancelled;
        if (answered && _machines[m.machineId].prizeType == PrizeType.Vault) delete activeMatch[m.machineId];
        _send(m.token, m.ownerA, m.stakeA);
        if (answered) _send(m.token, m.ownerB, m.stakeB);

        emit MatchCancelled(matchId, reason);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function matchInfo(uint256 matchId) external view returns (MatchView memory) {
        Match storage m = _match(matchId);
        return
            MatchView({
                machineId: m.machineId,
                status: m.status,
                winnerSide: m.winnerSide,
                caughtSlot: m.caughtSlot,
                openedAt: m.openedAt,
                deadline: m.deadline,
                agentA: m.agentA,
                agentB: m.agentB,
                ownerA: m.ownerA,
                ownerB: m.ownerB,
                token: m.token
            });
    }

    /// @notice The challenges waiting on a machine, in no particular order.
    function openMatches(uint8 machineId) external view returns (uint256[] memory) {
        return _open[machineId];
    }

    function recordOf(uint256 agentId) external view returns (Record memory) {
        return _records[agentId];
    }

    /// @notice An agent's settled matches, oldest first.
    function historyOf(uint256 agentId) external view returns (uint256[] memory) {
        return _history[agentId];
    }

    function autoplayAgents() external view returns (uint256[] memory) {
        return _autoplaying;
    }

    /// @notice An agent's autoplay settings. The amounts and style are readable only by the owner and operator.
    function autoplayOf(uint256 agentId) external view returns (Autoplay memory) {
        return _autoplay[agentId];
    }

    /// @notice Encrypted handles for a match. Each is readable only by whoever the contract granted access to.
    function matchHandles(
        uint256 matchId
    )
        external
        view
        returns (euint64 stakeA, euint64 stakeB, euint8 outcome, euint8 capturedSlot, euint8 rollA, euint8 rollB)
    {
        Match storage m = _match(matchId);
        return (m.stakeA, m.stakeB, m.outcome, m.capturedSlot, m.rollA, m.rollB);
    }

    /// @notice Encrypted move handles of one side. Only that side's owner and sender can decrypt them.
    function moveHandles(
        uint256 matchId,
        Side side
    ) external view returns (euint8 slot, euint8 grip, euint8 precision) {
        Move storage mv = side == Side.A ? _matches[matchId].moveA : _matches[matchId].moveB;
        return (mv.slot, mv.grip, mv.precision);
    }

    // ───────────────────────────── Internals ─────────────────────────

    function _vaultMachine(uint8 machineId) private view returns (Machine storage m) {
        m = _machine(machineId);
        if (m.prizeType != PrizeType.Vault) revert WrongPrizeType(machineId);
        if (address(prizeVault) == address(0)) revert PrizeVaultNotSet();
    }

    /// @dev Stores a challenge. The stake is already in escrow.
    function _post(
        uint8 machineId,
        uint256 agentId,
        address owner,
        euint64 stake,
        Move memory move
    ) private returns (uint256 matchId) {
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.machineId = machineId;
        m.status = Status.Open;
        m.openedAt = uint48(block.timestamp);
        m.agentA = agentId;
        m.ownerA = owner;
        m.stakeA = stake;
        m.moveA = move;

        _openIndex[matchId] = _open[machineId].length;
        _open[machineId].push(matchId);

        emit MatchOpened(matchId, machineId, agentId);
    }

    /// @dev Looks up a challenge that can still be answered by `agentId`.
    function _openMatch(uint256 matchId, uint256 agentId) private view returns (Match storage m) {
        m = _match(matchId);
        if (m.status != Status.Open) revert WrongStatus(m.status);
        if (agentId == m.agentA) revert SameAgent();
    }

    /// @dev Seats the opponent, draws the encrypted randomness, computes the result and marks only the winner
    ///      and the captured bear for public decryption. The draws stay private, and nobody can see any of it
    ///      inside this transaction, so there is nothing to gain by reverting on a bad result.
    function _play(
        uint256 matchId,
        Match storage m,
        uint256 agentId,
        address owner,
        euint64 stake,
        Move memory move
    ) private {
        _unlist(m.machineId, matchId);
        m.agentB = agentId;
        m.ownerB = owner;
        m.stakeB = stake;
        m.moveB = move;

        (euint8 outcome, euint8 captured, euint8 rollA, euint8 rollB) = _resolve(_machines[m.machineId], m.moveA, move);
        m.outcome = FHE.makePubliclyDecryptable(outcome);
        m.capturedSlot = FHE.makePubliclyDecryptable(captured);
        m.rollA = rollA;
        m.rollB = rollB;
        FHE.allowThis(rollA);
        FHE.allowThis(rollB);
        m.status = Status.Resolving;
        m.deadline = uint48(block.timestamp) + decryptTimeout;

        emit MatchAnswered(matchId, agentId, FHE.toBytes32(outcome), FHE.toBytes32(captured));
    }

    /// @dev Removes a challenge from its machine's waiting list.
    function _unlist(uint8 machineId, uint256 matchId) private {
        uint256[] storage list = _open[machineId];
        uint256 index = _openIndex[matchId];
        uint256 last = list[list.length - 1];
        list[index] = last;
        _openIndex[last] = index;
        list.pop();
        delete _openIndex[matchId];
    }

    function _remember(uint256 matchId, Match storage m, uint8 outcome, uint8 capturedSlot) private {
        uint8 tier = outcome == 0 ? 0 : _machines[m.machineId].tier[capturedSlot - 1];
        _tally(m.agentA, matchId, outcome == 1, outcome == 0, tier);
        _tally(m.agentB, matchId, outcome == 2, outcome == 0, tier);
    }

    function _tally(uint256 agentId, uint256 matchId, bool won, bool drawn, uint8 tier) private {
        Record storage r = _records[agentId];
        r.played++;
        if (won) {
            r.won++;
            r.bears[tier]++;
        } else if (drawn) {
            r.drawn++;
        }
        _history[agentId].push(matchId);
    }

    /// @dev Sanitises a sealed move and lets its owner, and whoever sent it, read it back. The opponent never can.
    function _lock(
        SealedMove calldata sealedMove,
        bytes calldata inputProof,
        address owner
    ) private returns (Move memory) {
        Move memory move = _sanitize(
            FHE.fromExternal(sealedMove.slot, inputProof),
            FHE.fromExternal(sealedMove.grip, inputProof),
            FHE.fromExternal(sealedMove.precision, inputProof)
        );
        _grant(move.slot, owner);
        _grant(move.grip, owner);
        _grant(move.precision, owner);
        if (msg.sender != owner) {
            FHE.allow(move.slot, msg.sender);
            FHE.allow(move.grip, msg.sender);
            FHE.allow(move.precision, msg.sender);
        }
        return move;
    }

    function _share(euint64 value, address owner, address operator) private {
        FHE.allowThis(value);
        FHE.allow(value, owner);
        FHE.allow(value, operator);
    }

    function _match(uint256 matchId) private view returns (Match storage m) {
        m = _matches[matchId];
        if (m.status == Status.None) revert UnknownMatch(matchId);
    }

    function _machine(uint8 machineId) private view returns (Machine storage m) {
        m = _machines[machineId];
        if (!m.exists) revert UnknownMachine(machineId);
    }

    function _requireAuthorized(uint256 agentId) private view returns (address owner) {
        if (!registry.isAuthorized(agentId, msg.sender)) revert NotAuthorized(agentId, msg.sender);
        owner = registry.ownerOf(agentId);
    }

    /// @dev Pulls `amount` from `from` into escrow and returns what actually moved.
    function _escrow(uint8 token, address from, euint64 amount) private returns (euint64 moved) {
        IERC7984 asset = _tokens[token];
        FHE.allowTransient(amount, address(asset));
        moved = asset.confidentialTransferFrom(from, address(this), amount);
        FHE.allowThis(moved);
        FHE.allow(moved, from);
    }

    /// @dev Releases escrowed funds to `to`. The recipient is public once the result is verified;
    ///      the amount stays encrypted.
    function _send(uint8 token, address to, euint64 amount) private {
        IERC7984 asset = _tokens[token];
        FHE.allowTransient(amount, address(asset));
        asset.confidentialTransfer(to, amount);
    }

    function _grant(euint8 value, address account) private {
        FHE.allowThis(value);
        FHE.allow(value, account);
    }

    /// @dev A move that breaks the rules (slot outside 1-5, grip or precision above the budget, or a
    ///      total above the budget) is replaced by grip 0 and precision 0. Slot is clamped into range.
    ///      No branch depends on the encrypted values, so an invalid move leaks nothing.
    function _sanitize(euint8 slot, euint8 grip, euint8 precision) private returns (Move memory move) {
        ebool slotOk = FHE.and(FHE.ge(slot, uint8(1)), FHE.le(slot, SLOTS));
        ebool budgetOk = FHE.and(
            FHE.and(FHE.le(grip, BUDGET), FHE.le(precision, BUDGET)),
            FHE.le(FHE.add(grip, precision), BUDGET)
        );
        ebool ok = FHE.and(slotOk, budgetOk);
        euint8 zero = FHE.asEuint8(0);
        move.slot = FHE.select(slotOk, slot, FHE.asEuint8(1));
        move.grip = FHE.select(ok, grip, zero);
        move.precision = FHE.select(ok, precision, zero);
    }

    /// @dev Encrypted lookup of a per-slot table by an encrypted slot.
    function _lookup(euint8 slot, uint8[5] memory table) private returns (euint8 value) {
        value = FHE.asEuint8(table[0]);
        for (uint8 i = 1; i < SLOTS; i++) {
            value = FHE.select(FHE.eq(slot, i + 1), FHE.asEuint8(table[i]), value);
        }
    }

    /// @dev Grab succeeds if roll < grip scaled to the roll range, after the tier penalty.
    ///      Grip 100 maps to a threshold of 128 (always succeeds) via g + g/4 + g/32.
    function _grabs(euint8 grip, euint8 penalty, euint8 roll) private returns (ebool) {
        euint8 effective = FHE.select(FHE.ge(grip, penalty), FHE.sub(grip, penalty), FHE.asEuint8(0));
        euint8 threshold = FHE.add(FHE.add(effective, FHE.shr(effective, 2)), FHE.shr(effective, 5));
        return FHE.lt(roll, threshold);
    }

    function _resolve(
        Machine storage machine,
        Move memory a,
        Move memory b
    ) private returns (euint8 outcome, euint8 captured, euint8 rollA, euint8 rollB) {
        rollA = FHE.randEuint8(ROLL_BOUND);
        rollB = FHE.randEuint8(ROLL_BOUND);

        (ebool aCaptures, ebool bCaptures) = _captures(machine, a, b, rollA, rollB);
        (outcome, captured) = _winner(machine, a, b, aCaptures, bCaptures);
    }

    /// @dev Which agents end up holding a bear. If both aim at the same bear, the higher precision grabs
    ///      first (a third encrypted draw breaks a tie) and the other can only take it if that grab failed.
    function _captures(
        Machine storage machine,
        Move memory a,
        Move memory b,
        euint8 rollA,
        euint8 rollB
    ) private returns (ebool aCaptures, ebool bCaptures) {
        ebool successA = _grabs(a.grip, _lookup(a.slot, machine.penalty), rollA);
        ebool successB = _grabs(b.grip, _lookup(b.slot, machine.penalty), rollB);

        ebool same = FHE.eq(a.slot, b.slot);
        ebool aFirst = FHE.select(
            FHE.gt(a.precision, b.precision),
            FHE.asEbool(true),
            FHE.select(FHE.eq(a.precision, b.precision), FHE.randEbool(), FHE.asEbool(false))
        );
        aCaptures = FHE.and(successA, FHE.or(FHE.not(same), FHE.or(aFirst, FHE.not(successB))));
        bCaptures = FHE.and(successB, FHE.or(FHE.not(same), FHE.or(FHE.not(aFirst), FHE.not(successA))));
    }

    /// @dev The higher tier captured wins. Tier value is 0 for "nothing captured", otherwise tier + 1,
    ///      so any capture beats an empty claw. Outcome: 0 draw, 1 A wins, 2 B wins.
    function _winner(
        Machine storage machine,
        Move memory a,
        Move memory b,
        ebool aCaptures,
        ebool bCaptures
    ) private returns (euint8 outcome, euint8 captured) {
        euint8 valueA = _tierValue(machine, a.slot, aCaptures);
        euint8 valueB = _tierValue(machine, b.slot, bCaptures);

        ebool aWins = FHE.gt(valueA, valueB);
        ebool bWins = FHE.gt(valueB, valueA);
        outcome = FHE.select(aWins, FHE.asEuint8(1), FHE.select(bWins, FHE.asEuint8(2), FHE.asEuint8(0)));
        captured = FHE.select(aWins, a.slot, FHE.select(bWins, b.slot, FHE.asEuint8(0)));
    }

    function _tierValue(Machine storage machine, euint8 slot, ebool captures) private returns (euint8) {
        return FHE.select(captures, FHE.add(_lookup(slot, machine.tier), uint8(1)), FHE.asEuint8(0));
    }

    /// @dev Wager machine payout. Escrow holds stakeA + stakeB. The pot is twice the smaller stake.
    ///      The winner takes the pot plus their own excess; the loser gets only their own excess.
    ///      A draw returns both stakes.
    function _payout(Match storage m, uint8 outcome) private {
        if (outcome == 0) {
            _send(m.token, m.ownerA, m.stakeA);
            _send(m.token, m.ownerB, m.stakeB);
            return;
        }
        euint64 matched = FHE.min(m.stakeA, m.stakeB);
        if (outcome == 1) {
            _send(m.token, m.ownerA, FHE.add(m.stakeA, matched));
            _send(m.token, m.ownerB, FHE.sub(m.stakeB, matched));
        } else {
            _send(m.token, m.ownerA, FHE.sub(m.stakeA, matched));
            _send(m.token, m.ownerB, FHE.add(m.stakeB, matched));
        }
    }

    /// @dev Sponsored machine payout. Both entry fees go to PrizeVault whatever the result, because the fee is the
    ///      price of a turn. A decisive result then pays the winner the position behind the captured bear. A winner
    ///      who did not actually pay the fee (an ERC-7984 transfer moves 0 when the balance is short) is paid
    ///      nothing, decided on the encrypted amount without a branch. A draw pays nothing and the bears stay put.
    function _payoutVault(Match storage m, uint8 outcome, uint8 capturedSlot) private {
        IPrizeVault vault = prizeVault;
        uint8 machineId = m.machineId;

        euint64 fees = FHE.add(m.stakeA, m.stakeB);
        FHE.allowTransient(fees, address(stakeToken));
        euint64 moved = stakeToken.confidentialTransfer(address(vault), fees);
        FHE.allowTransient(moved, address(vault));
        vault.creditFees(machineId, moved);

        if (outcome == 0) return;

        bool aWon = outcome == 1;
        ebool paidFee = FHE.eq(aWon ? m.stakeA : m.stakeB, _machines[machineId].entryFee);
        FHE.allowTransient(paidFee, address(vault));
        vault.payWinner(machineId, capturedSlot, aWon ? m.ownerA : m.ownerB, paidFee);
    }
}
