// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IPositionAdapter} from "./interfaces/IPositionAdapter.sol";

/// @title YieldCatcher
/// @notice A claw machine where depositors sell yield positions to players whose claws are already waiting.
///         A claw is a standing offer: a secret percentage of a position's worth, with money locked behind it. A bear
///         is one position, with the depositor's secret minimum percentage. The machine compares them without opening
///         either, the highest qualifying claw catches the bear, and only the winner is made public. The winner pays
///         their own percentage. ClawFi takes 4% of the position's worth out of the price.
///
///         A sale takes two transactions. The first compares and marks the winner for public decryption. The second,
///         which anyone may send, checks the decrypted winner and moves the money and the position. One comparison
///         is in play at a time, so a claw can never catch two bears.
///
/// @dev Secret: each claw's percentage and locked money (its owner may read them), each bear's minimum (its depositor
///      may read it), and the price paid (buyer and depositor). Public: who set a claw and the risk it accepts, each
///      position with its worth and risk, which claws were compared, and who caught what. Losing percentages are
///      never decrypted.
///
///      The owner can add and close position types, and nothing else. A claw only catches types that existed when it
///      was set, so a type added later can never reach money already locked.
contract YieldCatcher is ZamaEthereumConfig, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ───────────────────────────── Types ─────────────────────────────

    enum BearStatus {
        None,
        Waiting,
        Sold,
        Left
    }

    struct PositionType {
        IPositionAdapter adapter;
        bool open;
    }

    struct ClawOffer {
        address owner;
        uint48 expiresAt;
        uint8 slot; // 1-based, or 0 once the claw has left the machine
        uint8 maxRisk; // 1 low, 2 medium, 3 high
        uint8 types; // how many position types existed when it was set
        uint256 matchId; // the last comparison it was part of
        euint8 percent; // 0 if it was given outside 4 to 100, and then it never catches
        euint64 money; // what actually moved, which is 0 if the balance was short
    }

    struct Bear {
        address depositor;
        uint8 positionType;
        uint8 color; // 0 to 4, only to tell bears apart
        uint8 risk; // as it was when the bear arrived
        BearStatus status;
        uint48 arrivedAt;
        uint64 worth; // what the position was worth when it sold
        uint256 positionId;
        uint256 clawId; // the claw that caught it, once sold
        euint8 minimum;
        euint64 price; // once sold
    }

    struct Comparison {
        uint256 bearId;
        uint64 worth;
        uint48 deadline;
        euint8 winner; // 0 none, otherwise 1 + an index into `clawIds`
        uint256[] clawIds; // oldest first, so a tie goes to the older claw
    }

    // ─────────────────────────── Constants ───────────────────────────

    /// @notice The most claw slots a machine can be deployed with, so a full comparison fits in one transaction.
    uint8 public constant MAX_CLAW_SLOTS = 20;
    uint8 public constant COLORS = 5;
    uint8 public constant MIN_PERCENT = 4;
    uint8 public constant MAX_PERCENT = 100;
    uint8 public constant FEE_PERCENT = 4;
    /// @notice A position is accepted only if its asset can fall at least this far before liquidation.
    uint16 public constant MIN_ROOM_BPS = 1_000;
    uint48 public constant CLAW_LIFE = 24 hours;
    /// @notice The smallest position, one whole unit of a 6-decimal money token.
    uint256 public constant MIN_WORTH = 1e6;

    // ──────────────────────────── Storage ────────────────────────────

    /// @notice The confidential token claws lock and positions are paid for in.
    IERC7984 public immutable money;
    /// @notice The public token the fee for setting a claw is paid in. It is public because a confidential transfer
    ///         moves 0 instead of failing when the balance is short, which would let empty accounts fill the slots.
    IERC20 public immutable feeToken;
    address public immutable treasury;
    uint256 public immutable clawFee;
    uint8 public immutable clawSlots;
    /// @notice How long a comparison may wait for its result before anyone can cancel it.
    uint48 public immutable revealTimeout;

    uint256 public clawCount;
    uint256 public bearCount;
    uint256 public matchCount;
    /// @notice The comparison waiting for its result, or 0.
    uint256 public pendingMatch;
    /// @notice Whether a player has had their one try on a bear.
    mapping(uint256 bearId => mapping(address player => bool used)) public tried;

    PositionType[] private _types;
    mapping(uint256 clawId => ClawOffer claw) private _claws;
    mapping(uint256 bearId => Bear bear) private _bears;
    mapping(uint256 matchId => Comparison comparison) private _matches;
    mapping(uint8 slot => uint256 clawId) private _slots;
    uint256[5] private _colors;
    // Each player's own history, so it can be read without searching past events.
    mapping(address player => uint256[] clawIds) private _clawsOf;
    mapping(address depositor => uint256[] bearIds) private _depositsOf;
    mapping(address buyer => uint256[] bearIds) private _caughtBy;

    // ───────────────────────────── Events ────────────────────────────

    event PositionTypeSet(uint8 indexed positionType, address adapter, bool open);
    event ClawSet(uint256 indexed clawId, address indexed owner, uint8 slot, uint8 maxRisk, uint48 expiresAt);
    /// @dev A claw that left without catching: withdrawn, or expired.
    event ClawClosed(uint256 indexed clawId);
    event BearArrived(
        uint256 indexed bearId,
        address indexed depositor,
        uint8 color,
        uint8 positionType,
        uint256 positionId,
        uint256 worth,
        uint8 risk
    );
    event BearLeft(uint256 indexed bearId);
    /// @dev Carries the handle to decrypt, so a client needs no further read.
    event Compared(uint256 indexed matchId, uint256 indexed bearId, uint256[] clawIds, bytes32 winner);
    event Caught(uint256 indexed matchId, uint256 indexed bearId, uint256 indexed clawId, address buyer);
    event Missed(uint256 indexed matchId, uint256 indexed bearId);
    /// @dev The position became unsafe between the comparison and the result, so nothing changed hands.
    event SaleCalledOff(uint256 indexed matchId, uint256 indexed bearId);
    event ComparisonCancelled(uint256 indexed matchId, uint256 indexed bearId);

    // ───────────────────────────── Errors ────────────────────────────

    error InvalidSettings();
    error InvalidRisk(uint8 risk);
    error UnknownPositionType(uint8 positionType);
    error PositionNotAccepted(uint256 positionId);
    error MachineFull();
    error NoFreeColor();
    error Busy(uint256 matchId);
    error ClawNotInMachine(uint256 clawId);
    error ClawBusy(uint256 clawId);
    error NotClawOwner(address caller);
    error BearNotWaiting(uint256 bearId);
    error NotDepositor(address caller);
    error OwnBear(uint256 bearId);
    error AlreadyTried(uint256 bearId);
    error ClawCannotTake(uint256 clawId, uint256 bearId);
    error NotPending(uint256 matchId);
    error TooEarly(uint48 deadline);

    constructor(
        IERC7984 money_,
        IERC20 feeToken_,
        address treasury_,
        uint256 clawFee_,
        uint8 clawSlots_,
        uint48 revealTimeout_
    ) Ownable(msg.sender) {
        if (treasury_ == address(0) || clawSlots_ == 0 || clawSlots_ > MAX_CLAW_SLOTS || revealTimeout_ == 0) {
            revert InvalidSettings();
        }
        money = money_;
        feeToken = feeToken_;
        treasury = treasury_;
        clawFee = clawFee_;
        clawSlots = clawSlots_;
        revealTimeout = revealTimeout_;
    }

    // ───────────────────────────── Owner ─────────────────────────────

    function addPositionType(IPositionAdapter adapter) external onlyOwner returns (uint8 positionType) {
        positionType = uint8(_types.length);
        _types.push(PositionType(adapter, true));
        emit PositionTypeSet(positionType, address(adapter), true);
    }

    /// @notice Closes a type to new deposits and comparisons, or reopens it. Depositors can still take back.
    function setPositionTypeOpen(uint8 positionType, bool open) external onlyOwner {
        if (positionType >= _types.length) revert UnknownPositionType(positionType);
        _types[positionType].open = open;
        emit PositionTypeSet(positionType, address(_types[positionType].adapter), open);
    }

    // ───────────────────────────── Claws ─────────────────────────────

    /// @notice Hangs a claw for 24 hours and pays the fee. The percentage and the money to lock are encrypted and
    ///         covered by one input proof. Needs this contract as an operator of the money token and an allowance
    ///         of the fee token. An expired claw is cleared to make room, and its money returned.
    function setClaw(
        uint8 maxRisk,
        externalEuint8 percent,
        externalEuint64 amount,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 clawId) {
        if (maxRisk == 0 || maxRisk > 3) revert InvalidRisk(maxRisk);
        uint8 slot = _freeSlot();
        clawId = ++clawCount;
        _slots[slot] = clawId;
        _clawsOf[msg.sender].push(clawId);

        ClawOffer storage claw = _claws[clawId];
        claw.owner = msg.sender;
        claw.expiresAt = uint48(block.timestamp) + CLAW_LIFE;
        claw.slot = slot;
        claw.maxRisk = maxRisk;
        claw.types = uint8(_types.length);
        claw.percent = _checkedPercent(FHE.fromExternal(percent, inputProof));
        claw.money = _lock(FHE.fromExternal(amount, inputProof));
        FHE.allowThis(claw.percent);
        FHE.allow(claw.percent, msg.sender);
        FHE.allowThis(claw.money);
        FHE.allow(claw.money, msg.sender);

        if (clawFee != 0) feeToken.safeTransferFrom(msg.sender, treasury, clawFee);
        emit ClawSet(clawId, msg.sender, slot, maxRisk, claw.expiresAt);
    }

    /// @notice Takes a claw out and returns its money, except while it is being compared. The owner may at any
    ///         time, and anyone may once it has expired. The fee is not returned.
    function withdrawClaw(uint256 clawId) external nonReentrant {
        ClawOffer storage claw = _claws[clawId];
        if (claw.slot == 0) revert ClawNotInMachine(clawId);
        if (_isCompared(claw)) revert ClawBusy(clawId);
        if (msg.sender != claw.owner && block.timestamp < claw.expiresAt) revert NotClawOwner(msg.sender);
        _closeClaw(clawId, claw);
    }

    // ───────────────────────────── Bears ─────────────────────────────

    /// @notice Puts a position in the machine with an encrypted minimum percentage, and compares it with every claw
    ///         that accepts it. A minimum under 4 counts as 4. Needs approval to move the position.
    function deposit(
        uint8 positionType,
        uint256 positionId,
        externalEuint8 minimum,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 bearId) {
        _requireIdle();
        IPositionAdapter adapter = _openType(positionType);
        (uint256 worth, uint8 risk) = _appraise(adapter, positionId);

        bearId = ++bearCount;
        uint8 color = _freeColor();
        _colors[color] = bearId;

        Bear storage bear = _bears[bearId];
        bear.depositor = msg.sender;
        bear.positionType = positionType;
        bear.color = color;
        bear.risk = risk;
        bear.status = BearStatus.Waiting;
        bear.arrivedAt = uint48(block.timestamp);
        bear.positionId = positionId;
        _depositsOf[msg.sender].push(bearId);
        bear.minimum = FHE.max(FHE.fromExternal(minimum, inputProof), MIN_PERCENT);
        FHE.allowThis(bear.minimum);
        FHE.allow(bear.minimum, msg.sender);

        adapter.collection().transferFrom(msg.sender, address(this), positionId);
        emit BearArrived(bearId, msg.sender, color, positionType, positionId, worth, risk);

        uint256[] memory clawIds = _candidates(bearId, bear, risk);
        if (clawIds.length != 0) _compare(bearId, clawIds, uint64(worth));
    }

    /// @notice Sends one of the caller's claws after a waiting bear. Each player gets one try per bear, and being
    ///         compared when the bear arrived was that try.
    function tryBear(uint256 bearId, uint256 clawId) external nonReentrant {
        _requireIdle();
        Bear storage bear = _waitingBear(bearId);
        ClawOffer storage claw = _claws[clawId];
        if (claw.slot == 0 || block.timestamp >= claw.expiresAt) revert ClawNotInMachine(clawId);
        if (claw.owner != msg.sender) revert NotClawOwner(msg.sender);
        if (bear.depositor == msg.sender) revert OwnBear(bearId);
        if (tried[bearId][msg.sender]) revert AlreadyTried(bearId);

        (uint256 worth, uint8 risk) = _appraise(_openType(bear.positionType), bear.positionId);
        if (claw.maxRisk < risk || claw.types <= bear.positionType) revert ClawCannotTake(clawId, bearId);

        tried[bearId][msg.sender] = true;
        uint256[] memory clawIds = new uint256[](1);
        clawIds[0] = clawId;
        _compare(bearId, clawIds, uint64(worth));
    }

    /// @notice Returns a waiting bear's position to its depositor, while no comparison is running. The depositor may
    ///         ask at any such time, and anyone may once the position can no longer be sold, so it frees its color.
    function withdrawBear(uint256 bearId) external nonReentrant {
        _requireIdle();
        Bear storage bear = _waitingBear(bearId);
        if (msg.sender != bear.depositor && _isSellable(bear)) revert NotDepositor(msg.sender);

        bear.status = BearStatus.Left;
        _colors[bear.color] = 0;
        _types[bear.positionType].adapter.collection().transferFrom(address(this), bear.depositor, bear.positionId);
        emit BearLeft(bearId);
    }

    // ───────────────────────────── Results ───────────────────────────

    /// @notice Completes a comparison with its publicly decrypted winner. Anyone may call.
    function settle(
        uint256 matchId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external nonReentrant {
        if (matchId == 0 || matchId != pendingMatch) revert NotPending(matchId);
        Comparison storage comparison = _matches[matchId];
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(comparison.winner);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        uint8 winner = abi.decode(abiEncodedCleartexts, (uint8));
        pendingMatch = 0;

        uint256 bearId = comparison.bearId;
        Bear storage bear = _bears[bearId];
        if (winner == 0) {
            emit Missed(matchId, bearId);
        } else if (!_isSafe(_types[bear.positionType].adapter, bear.positionId)) {
            emit SaleCalledOff(matchId, bearId);
        } else {
            uint256 clawId = comparison.clawIds[winner - 1];
            bear.clawId = clawId;
            _caughtBy[_claws[clawId].owner].push(bearId);
            emit Caught(matchId, bearId, clawId, _claws[clawId].owner);
            _sell(bear, _claws[clawId], comparison.worth);
        }
    }

    /// @notice Releases a comparison whose result never came. Nothing changes hands.
    function cancelComparison(uint256 matchId) external {
        if (matchId == 0 || matchId != pendingMatch) revert NotPending(matchId);
        Comparison storage comparison = _matches[matchId];
        if (block.timestamp < comparison.deadline) revert TooEarly(comparison.deadline);
        pendingMatch = 0;
        emit ComparisonCancelled(matchId, comparison.bearId);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function clawOf(uint256 clawId) external view returns (ClawOffer memory) {
        return _claws[clawId];
    }

    function bearOf(uint256 bearId) external view returns (Bear memory) {
        return _bears[bearId];
    }

    function comparisonOf(uint256 matchId) external view returns (Comparison memory) {
        return _matches[matchId];
    }

    function positionTypes() external view returns (PositionType[] memory) {
        return _types;
    }

    /// @notice The claw in each slot, or 0 for a free one. An expired claw stays until it is cleared.
    function slots() external view returns (uint256[] memory clawIds) {
        clawIds = new uint256[](clawSlots);
        for (uint8 i = 0; i < clawSlots; i++) {
            clawIds[i] = _slots[i + 1];
        }
    }

    /// @notice Every claw a player has set, oldest first.
    function clawsOf(address player) external view returns (uint256[] memory) {
        return _clawsOf[player];
    }

    /// @notice Every bear a depositor has put in, oldest first.
    function depositsOf(address depositor) external view returns (uint256[] memory) {
        return _depositsOf[depositor];
    }

    /// @notice Every bear a buyer has caught, oldest first.
    function caughtBy(address buyer) external view returns (uint256[] memory) {
        return _caughtBy[buyer];
    }

    /// @notice The bear waiting in each color, or 0.
    function waitingBears() external view returns (uint256[5] memory) {
        return _colors;
    }

    // ─────────────────────────── Internals ───────────────────────────

    function _requireIdle() private view {
        if (pendingMatch != 0) revert Busy(pendingMatch);
    }

    function _isCompared(ClawOffer storage claw) private view returns (bool) {
        return pendingMatch != 0 && claw.matchId == pendingMatch;
    }

    function _waitingBear(uint256 bearId) private view returns (Bear storage bear) {
        bear = _bears[bearId];
        if (bear.status != BearStatus.Waiting) revert BearNotWaiting(bearId);
    }

    function _openType(uint8 positionType) private view returns (IPositionAdapter) {
        if (positionType >= _types.length || !_types[positionType].open) revert UnknownPositionType(positionType);
        return _types[positionType].adapter;
    }

    /// @dev The contract works out worth and risk itself: the depositor states neither.
    function _appraise(IPositionAdapter adapter, uint256 positionId) private view returns (uint256, uint8) {
        (uint256 worth, uint8 risk, uint16 roomBps) = adapter.assess(positionId);
        if (!_accepts(worth, roomBps)) revert PositionNotAccepted(positionId);
        return (worth, risk);
    }

    function _accepts(uint256 worth, uint16 roomBps) private pure returns (bool) {
        return roomBps >= MIN_ROOM_BPS && worth >= MIN_WORTH && worth <= type(uint64).max;
    }

    function _isSellable(Bear storage bear) private view returns (bool) {
        PositionType storage kind = _types[bear.positionType];
        (uint256 worth, , uint16 roomBps) = kind.adapter.assess(bear.positionId);
        return kind.open && _accepts(worth, roomBps);
    }

    /// @dev False once a position is closed, liquidated or open to liquidation.
    function _isSafe(IPositionAdapter adapter, uint256 positionId) private view returns (bool) {
        (, , uint16 roomBps) = adapter.assess(positionId);
        return roomBps != 0;
    }

    function _freeColor() private view returns (uint8) {
        for (uint8 color = 0; color < COLORS; color++) {
            if (_colors[color] == 0) return color;
        }
        revert NoFreeColor();
    }

    function _freeSlot() private returns (uint8) {
        uint8 expired = 0;
        for (uint8 slot = 1; slot <= clawSlots; slot++) {
            uint256 clawId = _slots[slot];
            if (clawId == 0) return slot;
            if (expired == 0 && _isStale(_claws[clawId])) expired = slot;
        }
        if (expired == 0) revert MachineFull();
        _closeClaw(_slots[expired], _claws[_slots[expired]]);
        return expired;
    }

    function _isStale(ClawOffer storage claw) private view returns (bool) {
        return block.timestamp >= claw.expiresAt && !_isCompared(claw);
    }

    function _closeClaw(uint256 clawId, ClawOffer storage claw) private {
        delete _slots[claw.slot];
        claw.slot = 0;
        _send(claw.owner, claw.money);
        emit ClawClosed(clawId);
    }

    /// @dev Branch-free: a percentage outside the range becomes 0, which is under every minimum.
    function _checkedPercent(euint8 percent) private returns (euint8) {
        ebool inRange = FHE.and(FHE.ge(percent, MIN_PERCENT), FHE.le(percent, MAX_PERCENT));
        return FHE.select(inRange, percent, FHE.asEuint8(0));
    }

    /// @dev Pulls `amount` from the caller and returns what actually moved.
    function _lock(euint64 amount) private returns (euint64 moved) {
        FHE.allowTransient(amount, address(money));
        moved = money.confidentialTransferFrom(msg.sender, address(this), amount);
    }

    function _send(address to, euint64 amount) private {
        FHE.allowTransient(amount, address(money));
        money.confidentialTransfer(to, amount);
    }

    /// @dev The claws that can be compared with a bear that has just arrived, oldest first. Being one of them uses
    ///      up the owner's try on this bear.
    function _candidates(uint256 bearId, Bear storage bear, uint8 risk) private returns (uint256[] memory clawIds) {
        uint256[] memory found = new uint256[](clawSlots);
        uint256 count = 0;
        for (uint8 slot = 1; slot <= clawSlots; slot++) {
            uint256 clawId = _slots[slot];
            if (clawId == 0 || !_canTake(_claws[clawId], bear, risk)) continue;
            tried[bearId][_claws[clawId].owner] = true;
            // Insertion by id: ids are handed out in order, so a lower id is an older claw.
            uint256 at = count++;
            while (at != 0 && found[at - 1] > clawId) {
                found[at] = found[at - 1];
                at--;
            }
            found[at] = clawId;
        }
        clawIds = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            clawIds[i] = found[i];
        }
    }

    function _canTake(ClawOffer storage claw, Bear storage bear, uint8 risk) private view returns (bool) {
        return
            block.timestamp < claw.expiresAt &&
            claw.owner != bear.depositor &&
            claw.maxRisk >= risk &&
            claw.types > bear.positionType;
    }

    /// @dev Branch-free. A claw qualifies if its percentage meets the minimum and its money covers the price. The
    ///      highest qualifying percentage wins, and only a strictly higher one displaces an older claw.
    function _compare(uint256 bearId, uint256[] memory clawIds, uint64 worth) private {
        uint256 matchId = ++matchCount;
        euint8 minimum = _bears[bearId].minimum;
        uint64 onePercent = worth / 100;
        euint8 best = FHE.asEuint8(0);
        euint8 winner = FHE.asEuint8(0);

        for (uint256 i = 0; i < clawIds.length; i++) {
            ClawOffer storage claw = _claws[clawIds[i]];
            claw.matchId = matchId;
            ebool covered = FHE.ge(claw.money, _price(claw.percent, onePercent));
            ebool qualifies = FHE.and(FHE.ge(claw.percent, minimum), covered);
            ebool leads = FHE.and(qualifies, FHE.gt(claw.percent, best));
            best = FHE.select(leads, claw.percent, best);
            winner = FHE.select(leads, FHE.asEuint8(uint8(i + 1)), winner);
        }

        FHE.allowThis(winner);
        FHE.makePubliclyDecryptable(winner);
        uint48 deadline = uint48(block.timestamp) + revealTimeout;
        _matches[matchId] = Comparison(bearId, worth, deadline, winner, clawIds);
        pendingMatch = matchId;
        emit Compared(matchId, bearId, clawIds, FHE.toBytes32(winner));
    }

    function _price(euint8 percent, uint64 onePercent) private returns (euint64) {
        return FHE.mul(FHE.asEuint64(percent), onePercent);
    }

    /// @dev The comparison established that the claw's money covers the price, and it could not change since.
    function _sell(Bear storage bear, ClawOffer storage claw, uint64 worth) private {
        address buyer = claw.owner;
        uint64 onePercent = worth / 100;
        euint64 price = _price(claw.percent, onePercent);
        uint64 fee = onePercent * FEE_PERCENT;

        bear.status = BearStatus.Sold;
        bear.worth = worth;
        bear.price = price;
        FHE.allowThis(price);
        FHE.allow(price, buyer);
        FHE.allow(price, bear.depositor);
        _colors[bear.color] = 0;
        delete _slots[claw.slot];
        claw.slot = 0;

        _send(bear.depositor, FHE.sub(price, fee));
        _send(treasury, FHE.asEuint64(fee));
        _send(buyer, FHE.sub(claw.money, price));
        _types[bear.positionType].adapter.collection().transferFrom(address(this), buyer, bear.positionId);
    }
}
