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
///         Wager machine ("Pot"): each player secretly picks a wager. The pot is twice the smaller wager
///         and each player's excess is returned privately, so neither amount is ever revealed.
///
///         Vault machine ("Sponsored"): each player pays a fixed entry fee and the winner is paid the position
///         PrizeVault holds behind the bear they captured. The match opens only when all five bears are stocked,
///         and one match per machine is in play at a time so two matches can never capture the same stocked bear.
///         Entry fees always go to PrizeVault, which splits them. A draw or an empty claw leaves the bears in place.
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
        Open, // created, waiting for an opponent
        Joined, // both in, moves being committed
        Settling, // result computed, waiting for the verified decryption
        Settled,
        Cancelled
    }

    enum CancelReason {
        Withdrawn, // creator left an open match
        CommitTimeout, // a side did not commit in time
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

    struct Match {
        uint8 machineId;
        Status status;
        uint48 deadline;
        uint256 agentA;
        uint256 agentB;
        address ownerA;
        address ownerB;
        bool committedA;
        bool committedB;
        euint64 stakeA;
        euint64 stakeB;
        Move moveA;
        Move moveB;
        euint8 outcome; // 0 draw, 1 A wins, 2 B wins
        euint8 capturedSlot;
        euint8 rollA;
        euint8 rollB;
    }

    // ──────────────────────────── Storage ────────────────────────────

    IAgentRegistry public immutable registry;
    IERC7984 public immutable stakeToken;
    uint48 public immutable commitTimeout;
    uint48 public immutable decryptTimeout;

    /// @notice The Sponsored machines' treasury. Set once by the owner after PrizeVault is deployed.
    IPrizeVault public prizeVault;
    /// @notice The joined match holding a Vault machine, or 0. Pot machines never use it.
    mapping(uint8 machineId => uint256 matchId) public activeMatch;

    uint8 public machineCount;
    uint256 public matchCount;
    mapping(uint8 machineId => Machine machine) private _machines;
    mapping(uint256 matchId => Match record) private _matches;

    // ───────────────────────────── Events ────────────────────────────

    event MachineAdded(uint8 indexed machineId, PrizeType prizeType);
    event MatchCreated(uint256 indexed matchId, uint8 indexed machineId, uint256 indexed agentA);
    event MatchJoined(uint256 indexed matchId, uint256 indexed agentB);
    event MoveCommitted(uint256 indexed matchId, uint256 indexed agentId);
    event SettleRequested(uint256 indexed matchId);
    event MatchSettled(uint256 indexed matchId, uint256 indexed winnerAgentId, uint8 capturedSlot);
    event MatchCancelled(uint256 indexed matchId, CancelReason reason);
    event DrawDisclosed(uint256 indexed matchId, uint256 indexed agentId);

    // ───────────────────────────── Errors ────────────────────────────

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
    error AlreadyCommitted(uint256 agentId);
    error NotReady();
    error TooEarly(uint48 deadline);
    error NotCreator();

    // ─────────────────────────── Constructor ─────────────────────────

    constructor(
        IAgentRegistry registry_,
        IERC7984 stakeToken_,
        uint48 commitTimeout_,
        uint48 decryptTimeout_
    ) Ownable(msg.sender) {
        registry = registry_;
        stakeToken = stakeToken_;
        commitTimeout = commitTimeout_;
        decryptTimeout = decryptTimeout_;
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

    /// @notice Opens a Wager match and escrows the creator's encrypted wager.
    /// @dev The wager is pulled from the agent owner, who must have set this contract as an operator of
    ///      the stake token. The amount that actually moved is stored, not the amount requested, because
    ///      an ERC-7984 transfer moves 0 when the balance is too low instead of reverting.
    function createMatch(
        uint8 machineId,
        uint256 agentId,
        externalEuint64 wager,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 matchId) {
        if (_machine(machineId).prizeType != PrizeType.Pot) revert WrongPrizeType(machineId);
        address owner = _requireAuthorized(agentId);
        matchId = _open(machineId, agentId, owner, FHE.fromExternal(wager, inputProof));
    }

    /// @notice Opens a Sponsored match and escrows the creator's entry fee. The machine must be fully stocked.
    function createVaultMatch(uint8 machineId, uint256 agentId) external nonReentrant returns (uint256 matchId) {
        Machine storage machine = _vaultMachine(machineId);
        if (!prizeVault.isReady(machineId)) revert MachineNotStocked(machineId);
        address owner = _requireAuthorized(agentId);
        matchId = _open(machineId, agentId, owner, FHE.asEuint64(machine.entryFee));
    }

    /// @notice Joins an open Wager match with the opponent's encrypted wager.
    function joinMatch(
        uint256 matchId,
        uint256 agentId,
        externalEuint64 wager,
        bytes calldata inputProof
    ) external nonReentrant {
        Match storage m = _openMatch(matchId, agentId);
        if (_machines[m.machineId].prizeType != PrizeType.Pot) revert WrongPrizeType(m.machineId);
        address owner = _requireAuthorized(agentId);
        _enter(matchId, m, agentId, owner, FHE.fromExternal(wager, inputProof));
    }

    /// @notice Joins an open Sponsored match and pays the entry fee. The machine locks to this match until it is
    ///         paid out or cancelled, and the two sides must have different owners.
    function joinVaultMatch(uint256 matchId, uint256 agentId) external nonReentrant {
        Match storage m = _openMatch(matchId, agentId);
        Machine storage machine = _vaultMachine(m.machineId);
        if (!prizeVault.isReady(m.machineId)) revert MachineNotStocked(m.machineId);
        uint256 busy = activeMatch[m.machineId];
        if (busy != 0) revert MachineBusy(m.machineId, busy);
        address owner = _requireAuthorized(agentId);
        if (owner == m.ownerA) revert SameOwner();

        activeMatch[m.machineId] = matchId;
        _enter(matchId, m, agentId, owner, FHE.asEuint64(machine.entryFee));
    }

    /// @notice Locks one encrypted move. Each side can commit once.
    function commitMove(
        uint256 matchId,
        uint256 agentId,
        externalEuint8 slot,
        externalEuint8 grip,
        externalEuint8 precision,
        bytes calldata inputProof
    ) external {
        Match storage m = _match(matchId);
        if (m.status != Status.Joined) revert WrongStatus(m.status);
        _requireAuthorized(agentId);

        Move memory move = _sanitize(
            FHE.fromExternal(slot, inputProof),
            FHE.fromExternal(grip, inputProof),
            FHE.fromExternal(precision, inputProof)
        );
        address owner;
        if (agentId == m.agentA) {
            if (m.committedA) revert AlreadyCommitted(agentId);
            m.committedA = true;
            m.moveA = move;
            owner = m.ownerA;
        } else if (agentId == m.agentB) {
            if (m.committedB) revert AlreadyCommitted(agentId);
            m.committedB = true;
            m.moveB = move;
            owner = m.ownerB;
        } else {
            revert NotInMatch(agentId);
        }

        // The contract computes on the move; the owner and the sender can read it back. The opponent never can.
        _grant(move.slot, owner);
        _grant(move.grip, owner);
        _grant(move.precision, owner);
        if (msg.sender != owner) {
            FHE.allow(move.slot, msg.sender);
            FHE.allow(move.grip, msg.sender);
            FHE.allow(move.precision, msg.sender);
        }

        emit MoveCommitted(matchId, agentId);
    }

    /// @notice Draws the encrypted randomness, computes the result and marks it for public decryption.
    ///         Anyone may call. The caller cannot see the draws, so choosing when to call gains nothing.
    function settle(uint256 matchId) external {
        Match storage m = _match(matchId);
        if (m.status != Status.Joined) revert WrongStatus(m.status);
        if (!m.committedA || !m.committedB) revert NotReady();

        Machine storage machine = _machines[m.machineId];
        (euint8 outcome, euint8 captured, euint8 rollA, euint8 rollB) = _resolve(machine, m.moveA, m.moveB);

        // Only the winner and the captured bear become public. The draws stay private.
        m.outcome = FHE.makePubliclyDecryptable(outcome);
        m.capturedSlot = FHE.makePubliclyDecryptable(captured);
        m.rollA = rollA;
        m.rollB = rollB;
        FHE.allowThis(rollA);
        FHE.allowThis(rollB);
        m.status = Status.Settling;
        m.deadline = uint48(block.timestamp) + decryptTimeout;

        emit SettleRequested(matchId);
    }

    /// @notice Pays out a settled match. Anyone may submit the decryption result; it is accepted only
    ///         with a valid KMS decryption proof for exactly the handles stored at settlement.
    function finalize(
        uint256 matchId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external nonReentrant {
        Match storage m = _match(matchId);
        if (m.status != Status.Settling) revert WrongStatus(m.status);

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(m.outcome);
        handles[1] = FHE.toBytes32(m.capturedSlot);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        (uint8 outcome, uint8 capturedSlot) = abi.decode(abiEncodedCleartexts, (uint8, uint8));
        m.status = Status.Settled;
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

    /// @notice Refunds both wagers when a match is stuck. The creator may leave an open match at any time;
    ///         once joined, either side may cancel after the commit or decryption deadline.
    function cancel(uint256 matchId) external nonReentrant {
        Match storage m = _match(matchId);
        CancelReason reason;

        if (m.status == Status.Open) {
            if (!registry.isAuthorized(m.agentA, msg.sender)) revert NotCreator();
            reason = CancelReason.Withdrawn;
        } else if (m.status == Status.Joined || m.status == Status.Settling) {
            if (!registry.isAuthorized(m.agentA, msg.sender) && !registry.isAuthorized(m.agentB, msg.sender)) {
                revert NotInMatch(0);
            }
            if (block.timestamp <= m.deadline) revert TooEarly(m.deadline);
            reason = m.status == Status.Joined ? CancelReason.CommitTimeout : CancelReason.DecryptTimeout;
        } else {
            revert WrongStatus(m.status);
        }

        bool joined = m.status != Status.Open;
        m.status = Status.Cancelled;
        if (joined && _machines[m.machineId].prizeType == PrizeType.Vault) delete activeMatch[m.machineId];
        _send(m.ownerA, m.stakeA);
        if (joined) _send(m.ownerB, m.stakeB);

        emit MatchCancelled(matchId, reason);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function matchInfo(
        uint256 matchId
    )
        external
        view
        returns (
            uint8 machineId,
            Status status,
            uint48 deadline,
            uint256 agentA,
            uint256 agentB,
            bool committedA,
            bool committedB
        )
    {
        Match storage m = _match(matchId);
        return (m.machineId, m.status, m.deadline, m.agentA, m.agentB, m.committedA, m.committedB);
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

    /// @dev Creates a match for `agentId` and escrows `amount` (a wager, or a Vault machine's entry fee).
    function _open(uint8 machineId, uint256 agentId, address owner, euint64 amount) private returns (uint256 matchId) {
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.machineId = machineId;
        m.status = Status.Open;
        m.agentA = agentId;
        m.ownerA = owner;
        m.stakeA = _escrow(owner, amount);

        emit MatchCreated(matchId, machineId, agentId);
    }

    /// @dev Looks up a match that can still be joined by `agentId`.
    function _openMatch(uint256 matchId, uint256 agentId) private view returns (Match storage m) {
        m = _match(matchId);
        if (m.status != Status.Open) revert WrongStatus(m.status);
        if (agentId == m.agentA) revert SameAgent();
    }

    /// @dev Seats the opponent and escrows `amount` (a wager, or a Vault machine's entry fee).
    function _enter(uint256 matchId, Match storage m, uint256 agentId, address owner, euint64 amount) private {
        m.status = Status.Joined;
        m.deadline = uint48(block.timestamp) + commitTimeout;
        m.agentB = agentId;
        m.ownerB = owner;
        m.stakeB = _escrow(owner, amount);

        emit MatchJoined(matchId, agentId);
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
    function _escrow(address from, euint64 amount) private returns (euint64 moved) {
        FHE.allowTransient(amount, address(stakeToken));
        moved = stakeToken.confidentialTransferFrom(from, address(this), amount);
        FHE.allowThis(moved);
        FHE.allow(moved, from);
    }

    /// @dev Releases escrowed funds to `to`. The recipient is public once the result is verified;
    ///      the amount stays encrypted.
    function _send(address to, euint64 amount) private {
        FHE.allowTransient(amount, address(stakeToken));
        stakeToken.confidentialTransfer(to, amount);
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
            _send(m.ownerA, m.stakeA);
            _send(m.ownerB, m.stakeB);
            return;
        }
        euint64 matched = FHE.min(m.stakeA, m.stakeB);
        if (outcome == 1) {
            _send(m.ownerA, FHE.add(m.stakeA, matched));
            _send(m.ownerB, FHE.sub(m.stakeB, matched));
        } else {
            _send(m.ownerA, FHE.sub(m.stakeA, matched));
            _send(m.ownerB, FHE.add(m.stakeB, matched));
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
