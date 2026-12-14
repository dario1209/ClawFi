// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32, euint64, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IPositionAdapter} from "./interfaces/IPositionAdapter.sol";

/// @title YieldCatcher
/// @notice A claw machine where depositors sell yield positions to players. A claw is an offer: a secret percentage of
///         a position's worth, with money locked behind it. A bear is one position, with the depositor's secret
///         minimum percentage. The machine compares them without opening either, the highest qualifying claw catches
///         the bear, and the winner pays their own percentage. ClawFi takes 4% of the position's worth out of the
///         price.
///
///         Any number of claws may wait, at a fee that rises along a bonding curve to deter flooding the rail. All
///         those waiting when a bear arrives are compared with it, in batches if there are many. If none catches it, a
///         case opens for a fixed time. Players may pay to open drawers, each telling them alone whether the minimum
///         lies in one fixed range, and may each enter one sealed claw. All of them are compared together when the
///         case closes. With no winner the bear goes home, and the same position cannot come back for a day.
///
///         Nobody can search for a minimum: each listing is answered at most twice, once for the claws that were
///         waiting and once for all the case's claws together, and the drawers never narrow it past one range.
///
/// @dev Secret: each claw's percentage and locked money (its owner may read them), each bear's minimum (its depositor
///      may read it), each drawer's answer (the player who opened it), and the price paid (buyer and depositor).
///      Public: who set or entered a claw, who opened which drawer, each position with its worth and risk, which claws
///      were compared, and who caught what. Losing percentages are never decrypted.
///
///      The owner can add and close position types, and nothing else. A waiting claw only catches types that existed
///      when it was set, so a type added later can never reach money already locked.
contract YieldCatcher is ZamaEthereumConfig, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ───────────────────────────── Types ─────────────────────────────

    enum BearStatus {
        None,
        Arriving, // being compared with the claws that were waiting
        Open, // a case is open
        Closing, // the case's claws are being compared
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
        bool held; // its money is still locked here
        uint8 maxRisk; // 1 low, 2 medium, 3 high
        uint8 types; // how many position types existed when it was set
        uint256 bearId; // the case it was entered in, or 0 for a waiting claw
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
        uint64 worth; // when it arrived, which fees are based on, then when it sold
        uint48 closesAt; // when its case closes, or 0 if none opened
        uint256 matchId; // its latest comparison
        uint256 positionId;
        uint256 clawId; // the claw that caught it, once sold
        euint8 minimum;
        euint64 price; // once sold
    }

    struct Comparison {
        uint256 bearId;
        uint64 worth;
        uint48 deadline; // 0 until every claw has been compared
        euint32 winner; // 0 none, otherwise 1 + an index into `clawIds`
        uint256[] clawIds; // oldest first, so a tie goes to the older claw
    }

    // ─────────────────────────── Constants ───────────────────────────

    /// @notice The largest batch a machine can be deployed with, so that comparing one fits in one transaction.
    uint8 public constant MAX_BATCH = 20;
    /// @dev The most places on the rail one call looks through, including those of claws that have left it.
    uint256 private constant SCAN = 100;
    uint8 public constant COLORS = 5;
    uint8 public constant MIN_PERCENT = 4;
    uint8 public constant MAX_PERCENT = 100;
    uint8 public constant FEE_PERCENT = 4;
    /// @notice A position is accepted only if its asset can fall at least this far before liquidation.
    uint16 public constant MIN_ROOM_BPS = 1_000;
    uint48 public constant CLAW_LIFE = 24 hours;
    /// @notice The smallest position, one whole unit of a 6-decimal money token.
    uint256 public constant MIN_WORTH = 1e6;
    /// @notice Fees, in basis points of the position's worth when it arrived.
    uint16 public constant LISTING_FEE_BPS = 100;
    uint16 public constant DRAWER_FEE_BPS = 25;
    uint16 public constant CASE_CLAW_FEE_BPS = 50;
    /// @notice The bonding curve on waiting claws, there to deter cheating by flooding the rail. The first
    ///         `FLAT_CLAWS` hung within 24 hours cost `clawFee`, and each one after adds `clawFee / CURVE_STEP` more.
    uint256 public constant FLAT_CLAWS = 50;
    uint256 public constant CURVE_STEP = 10;
    /// @notice The drawers of a case: 4-25, 26-50, 51-75 and 76-100.
    uint8 public constant DRAWERS = 4;
    /// @notice How long after going home unsold a position must wait to come back. No claw outlives it.
    uint48 public constant RELIST_DELAY = CLAW_LIFE;

    // ──────────────────────────── Storage ────────────────────────────

    /// @notice The confidential token claws lock and positions are paid for in.
    IERC7984 public immutable money;
    /// @notice The public token fees are paid in. It is public because a confidential transfer moves 0 instead of
    ///         failing when the balance is short, which would let empty accounts fill places and open drawers.
    IERC20 public immutable feeToken;
    address public immutable treasury;
    /// @notice The base fee for a waiting claw, and the least a case claw costs.
    uint256 public immutable clawFee;
    /// @notice The most claws compared in one transaction.
    uint8 public immutable batchSize;
    /// @notice How long a comparison may wait for its result before anyone can cancel it.
    uint48 public immutable revealTimeout;
    /// @notice How long a case stays open.
    uint48 public immutable caseDuration;

    uint256 public clawCount;
    uint256 public bearCount;
    uint256 public matchCount;
    /// @notice The comparison of waiting claws that is awaiting its result, or 0. Cases do not use it.
    uint256 public pendingMatch;
    /// @notice Whether a player has entered their one claw in a bear's case.
    mapping(uint256 bearId => mapping(address player => bool done)) public entered;
    /// @notice When a position that went home unsold may come back.
    mapping(bytes32 position => uint48 from) private _relistableAt;
    mapping(uint256 bearId => uint256[] clawIds) private _caseClaws;
    mapping(uint256 bearId => mapping(address player => mapping(uint8 drawer => ebool))) private _clues;
    // The leading percentage of a comparison, carried from one batch to the next and never decrypted.
    mapping(uint256 matchId => euint8 percent) private _best;

    PositionType[] private _types;
    mapping(uint256 clawId => ClawOffer claw) private _claws;
    mapping(uint256 bearId => Bear bear) private _bears;
    mapping(uint256 matchId => Comparison comparison) private _matches;
    // Every waiting claw ever set, oldest first. All live equally long, so the expired ones are always at the front,
    // and `_railHead` steps past them.
    uint256[] private _rail;
    uint256 private _railHead;
    // The arrival being compared: the rail places still to look at, and the newest claw that was waiting for it.
    uint256 private _next;
    uint256 private _end;
    uint256 private _cutoff;
    uint256[5] private _colors;
    // Each player's own history, so it can be read without searching past events.
    mapping(address player => uint256[] clawIds) private _clawsOf;
    mapping(address depositor => uint256[] bearIds) private _depositsOf;
    mapping(address buyer => uint256[] bearIds) private _caughtBy;

    // ───────────────────────────── Events ────────────────────────────

    event PositionTypeSet(uint8 indexed positionType, address adapter, bool open);
    event ClawSet(uint256 indexed clawId, address indexed owner, uint8 maxRisk, uint48 expiresAt);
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
    event CaseOpened(uint256 indexed bearId, uint48 closesAt);
    event CaseClawSet(uint256 indexed clawId, address indexed owner, uint256 indexed bearId, uint256 place);
    /// @dev Carries the answer's handle, which only the player may decrypt.
    event DrawerOpened(uint256 indexed bearId, address indexed player, uint8 drawer, bytes32 answer);
    /// @dev Carries the handle to decrypt, so a client needs no further read.
    event Compared(uint256 indexed matchId, uint256 indexed bearId, uint256 claws, bytes32 winner);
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
    error NoFreeColor();
    error Busy(uint256 matchId);
    error ClawNotInMachine(uint256 clawId);
    error ClawBusy(uint256 clawId);
    error NotClawOwner(address caller);
    error CaseNotOpen(uint256 bearId);
    error NotComparing(uint256 bearId);
    error CaseStillOpen(uint48 closesAt);
    error OwnBear(uint256 bearId);
    error AlreadyEntered(uint256 bearId);
    error UnknownDrawer(uint8 drawer);
    error FeeAboveLimit(uint256 fee);
    error DrawerAlreadyOpen(uint8 drawer);
    error TooSoon(uint48 relistableAt);
    error NotPending(uint256 matchId);
    error TooEarly(uint48 deadline);

    constructor(
        IERC7984 money_,
        IERC20 feeToken_,
        address treasury_,
        uint256 clawFee_,
        uint8 batchSize_,
        uint48 revealTimeout_,
        uint48 caseDuration_
    ) Ownable(msg.sender) {
        if (treasury_ == address(0) || batchSize_ == 0 || batchSize_ > MAX_BATCH) revert InvalidSettings();
        if (revealTimeout_ == 0 || caseDuration_ == 0) revert InvalidSettings();
        money = money_;
        feeToken = feeToken_;
        treasury = treasury_;
        clawFee = clawFee_;
        batchSize = batchSize_;
        revealTimeout = revealTimeout_;
        caseDuration = caseDuration_;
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
    ///         of the fee token. There is no limit on how many claws may wait. The fee is `nextClawFee`, and the call
    ///         is refused if that has risen above `maxFee`.
    function setClaw(
        uint8 maxRisk,
        externalEuint8 percent,
        externalEuint64 amount,
        bytes calldata inputProof,
        uint256 maxFee
    ) external nonReentrant returns (uint256 clawId) {
        if (maxRisk == 0 || maxRisk > 3) revert InvalidRisk(maxRisk);
        _dropExpired();
        uint256 fee = _curveFee(_rail.length - _railHead);
        if (fee > maxFee) revert FeeAboveLimit(fee);
        clawId = ++clawCount;
        _rail.push(clawId);
        _clawsOf[msg.sender].push(clawId);

        ClawOffer storage claw = _claws[clawId];
        claw.owner = msg.sender;
        claw.expiresAt = uint48(block.timestamp) + CLAW_LIFE;
        claw.held = true;
        claw.maxRisk = maxRisk;
        claw.types = uint8(_types.length);
        _seal(claw, percent, amount, inputProof);

        if (fee != 0) feeToken.safeTransferFrom(msg.sender, treasury, fee);
        emit ClawSet(clawId, msg.sender, maxRisk, claw.expiresAt);
    }

    /// @notice Takes a claw out and returns its money. A waiting claw: its owner may at any time it is not being
    ///         compared, and anyone may once it has expired. A case claw: anyone may, once its case is over and it did
    ///         not win. The fee is not returned.
    function withdrawClaw(uint256 clawId) external nonReentrant {
        ClawOffer storage claw = _claws[clawId];
        if (!claw.held) revert ClawNotInMachine(clawId);
        if (claw.bearId == 0) {
            if (_isCompared(clawId, claw)) revert ClawBusy(clawId);
            if (msg.sender != claw.owner && block.timestamp < claw.expiresAt) revert NotClawOwner(msg.sender);
            _closeClaw(clawId, claw);
        } else {
            BearStatus status = _bears[claw.bearId].status;
            if (status != BearStatus.Sold && status != BearStatus.Left) revert ClawBusy(clawId);
            _closeClaw(clawId, claw);
        }
    }

    // ───────────────────────────── Bears ─────────────────────────────

    /// @notice Puts a position in the machine with an encrypted minimum percentage, for a listing fee. It is compared
    ///         with every waiting claw that accepts it, or its case opens at once if there is none. A minimum under 4
    ///         counts as 4, and one over 100 as 100. Needs approval to move the position and to take the fee.
    function deposit(
        uint8 positionType,
        uint256 positionId,
        externalEuint8 minimum,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 bearId) {
        _requireIdle();
        IPositionAdapter adapter = _openType(positionType);
        uint48 from = relistableAt(positionType, positionId);
        if (block.timestamp < from) revert TooSoon(from);
        (uint256 worth, uint8 risk) = _appraise(adapter, positionId);

        bearId = ++bearCount;
        uint8 color = _freeColor();
        _colors[color] = bearId;

        Bear storage bear = _bears[bearId];
        bear.depositor = msg.sender;
        bear.positionType = positionType;
        bear.color = color;
        bear.risk = risk;
        bear.arrivedAt = uint48(block.timestamp);
        bear.worth = uint64(worth);
        bear.positionId = positionId;
        _depositsOf[msg.sender].push(bearId);
        bear.minimum = FHE.min(FHE.max(FHE.fromExternal(minimum, inputProof), MIN_PERCENT), MAX_PERCENT);
        FHE.allowThis(bear.minimum);
        FHE.allow(bear.minimum, msg.sender);

        adapter.collection().transferFrom(msg.sender, address(this), positionId);
        feeToken.safeTransferFrom(msg.sender, treasury, _share(worth, LISTING_FEE_BPS));
        emit BearArrived(bearId, msg.sender, color, positionType, positionId, worth, risk);

        _dropExpired();
        if (_railHead == _rail.length) {
            _openCase(bearId, bear);
        } else {
            bear.status = BearStatus.Arriving;
            pendingMatch = _startMatch(bearId, uint64(worth));
            _next = _railHead;
            _end = _rail.length;
            _cutoff = clawCount;
            _compareWaiting(bearId, bear);
        }
    }

    /// @notice Compares the next batch of waiting claws with a bear that has just arrived, when there were too many
    ///         for one transaction. Anyone may, until the result is out. Nothing is revealed before the last batch.
    function continueArrival(uint256 bearId) external nonReentrant {
        Bear storage bear = _bears[bearId];
        if (bear.status != BearStatus.Arriving || _matches[bear.matchId].deadline != 0) revert NotComparing(bearId);
        _compareWaiting(bearId, bear);
    }

    // ───────────────────────────── Cases ─────────────────────────────

    /// @notice Pays to learn, privately, whether a bear's minimum lies in one drawer's range. The answer is computed
    ///         from the minimum itself. The fee goes to ClawFi, so that a listing that will not sell earns its
    ///         depositor nothing.
    function openDrawer(uint256 bearId, uint8 drawer) external nonReentrant {
        Bear storage bear = _openCaseOf(bearId);
        if (drawer >= DRAWERS) revert UnknownDrawer(drawer);
        if (FHE.isInitialized(_clues[bearId][msg.sender][drawer])) revert DrawerAlreadyOpen(drawer);

        uint8 low = drawer == 0 ? MIN_PERCENT : drawer * 25 + 1;
        ebool answer = FHE.and(FHE.ge(bear.minimum, low), FHE.le(bear.minimum, (drawer + 1) * 25));
        _clues[bearId][msg.sender][drawer] = answer;
        FHE.allowThis(answer);
        FHE.allow(answer, msg.sender);

        feeToken.safeTransferFrom(msg.sender, treasury, _share(bear.worth, DRAWER_FEE_BPS));
        emit DrawerOpened(bearId, msg.sender, drawer, FHE.toBytes32(answer));
    }

    /// @notice Enters the caller's one sealed claw in a case. Its money stays locked until the case is over. There is
    /// no limit on how many claws a case takes, so nobody can be shut out.
    function enterCase(
        uint256 bearId,
        externalEuint8 percent,
        externalEuint64 amount,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 clawId) {
        Bear storage bear = _openCaseOf(bearId);
        if (entered[bearId][msg.sender]) revert AlreadyEntered(bearId);

        entered[bearId][msg.sender] = true;
        clawId = ++clawCount;
        _caseClaws[bearId].push(clawId);
        _clawsOf[msg.sender].push(clawId);

        ClawOffer storage claw = _claws[clawId];
        claw.owner = msg.sender;
        claw.expiresAt = bear.closesAt;
        claw.held = true;
        claw.bearId = bearId;
        _seal(claw, percent, amount, inputProof);

        feeToken.safeTransferFrom(msg.sender, treasury, caseClawFee(bearId));
        emit CaseClawSet(clawId, msg.sender, bearId, _caseClaws[bearId].length);
    }

    /// @notice Ends a case whose time is up and compares its claws, up to `batchSize` of them in each call, so call
    /// until the result is out. Anyone may. The result covers every claw at once, and nothing is revealed before the
    /// last batch. With no claws, or a position that can no longer be sold, the bear goes straight home.
    function closeCase(uint256 bearId) external nonReentrant {
        Bear storage bear = _bears[bearId];
        uint256[] storage entries = _caseClaws[bearId];
        if (bear.status == BearStatus.Open) {
            if (block.timestamp < bear.closesAt) revert CaseStillOpen(bear.closesAt);
            PositionType storage kind = _types[bear.positionType];
            (uint256 worth, , uint16 roomBps) = kind.adapter.assess(bear.positionId);
            if (entries.length == 0 || !kind.open || !_accepts(worth, roomBps)) {
                _sendHome(bearId, bear);
                return;
            }
            bear.status = BearStatus.Closing;
            _startMatch(bearId, uint64(worth));
        } else if (bear.status != BearStatus.Closing || _matches[bear.matchId].deadline != 0) {
            revert CaseNotOpen(bearId);
        }

        uint256 matchId = bear.matchId;
        uint256 done = _matches[matchId].clawIds.length;
        uint256 count = entries.length - done;
        if (count > batchSize) count = batchSize;
        uint256[] memory batch = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            batch[i] = entries[done + i];
        }
        _rank(matchId, batch);
        if (done + count == entries.length) _publish(matchId);
    }

    // ───────────────────────────── Results ───────────────────────────

    /// @notice Completes a comparison with its publicly decrypted winner. Anyone may call.
    function settle(
        uint256 matchId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external nonReentrant {
        (Comparison storage comparison, Bear storage bear) = _awaiting(matchId);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(comparison.winner);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        uint32 winner = abi.decode(abiEncodedCleartexts, (uint32));
        if (pendingMatch == matchId) pendingMatch = 0;

        uint256 bearId = comparison.bearId;
        if (winner == 0) {
            emit Missed(matchId, bearId);
            if (bear.status == BearStatus.Arriving) _openCase(bearId, bear);
            else _sendHome(bearId, bear);
        } else if (!_isSafe(_types[bear.positionType].adapter, bear.positionId)) {
            emit SaleCalledOff(matchId, bearId);
            _sendHome(bearId, bear);
        } else {
            uint256 clawId = comparison.clawIds[winner - 1];
            bear.clawId = clawId;
            _caughtBy[_claws[clawId].owner].push(bearId);
            emit Caught(matchId, bearId, clawId, _claws[clawId].owner);
            _sell(bear, _claws[clawId], comparison.worth);
        }
    }

    /// @notice Releases a comparison whose result never came. Nothing changes hands and the bear goes home.
    function cancelComparison(uint256 matchId) external nonReentrant {
        (Comparison storage comparison, Bear storage bear) = _awaiting(matchId);
        if (block.timestamp < comparison.deadline) revert TooEarly(comparison.deadline);
        if (pendingMatch == matchId) pendingMatch = 0;
        emit ComparisonCancelled(matchId, comparison.bearId);
        _sendHome(comparison.bearId, bear);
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

    /// @notice The claws entered in a bear's case, in the order they came.
    function caseClaws(uint256 bearId) external view returns (uint256[] memory) {
        return _caseClaws[bearId];
    }

    /// @notice A player's answer from one drawer, or an empty handle if they have not opened it.
    function clueOf(uint256 bearId, address player, uint8 drawer) external view returns (ebool) {
        return _clues[bearId][player][drawer];
    }

    /// @notice What the next waiting claw costs. It counts every claw hung in the past 24 hours, including those that
    ///         have since left, so taking claws out does not bring the price down.
    function nextClawFee() external view returns (uint256) {
        return _curveFee(_rail.length - _firstLive());
    }

    /// @notice What entering a claw in a bear's case costs.
    function caseClawFee(uint256 bearId) public view returns (uint256) {
        uint256 share = _share(_bears[bearId].worth, CASE_CLAW_FEE_BPS);
        return share > clawFee ? share : clawFee;
    }

    /// @notice When a position may next be put in the machine. 0 if it may now.
    function relistableAt(uint8 positionType, uint256 positionId) public view returns (uint48) {
        return _relistableAt[_positionKey(positionType, positionId)];
    }

    function positionTypes() external view returns (PositionType[] memory) {
        return _types;
    }

    /// @notice The claws waiting on the rail, oldest first. For reading from outside the chain.
    function waitingClaws() external view returns (uint256[] memory clawIds) {
        uint256[] memory found = new uint256[](_rail.length - _railHead);
        uint256 count = 0;
        for (uint256 i = _railHead; i < _rail.length; i++) {
            ClawOffer storage claw = _claws[_rail[i]];
            if (claw.held && block.timestamp < claw.expiresAt) found[count++] = _rail[i];
        }
        clawIds = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            clawIds[i] = found[i];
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

    /// @notice The bear in the machine in each color, or 0.
    function waitingBears() external view returns (uint256[5] memory) {
        return _colors;
    }

    // ─────────────────────────── Internals ───────────────────────────

    function _requireIdle() private view {
        if (pendingMatch != 0) revert Busy(pendingMatch);
    }

    /// @dev True while a waiting claw may still win the arrival being compared. Until the result is out, that is every
    ///      claw that was waiting when the bear arrived, so none can be pulled before its turn.
    function _isCompared(uint256 clawId, ClawOffer storage claw) private view returns (bool) {
        if (pendingMatch == 0) return false;
        Comparison storage comparison = _matches[pendingMatch];
        if (comparison.deadline != 0) return claw.matchId == pendingMatch;
        return clawId <= _cutoff && claw.expiresAt > _bears[comparison.bearId].arrivedAt;
    }

    function _openCaseOf(uint256 bearId) private view returns (Bear storage bear) {
        bear = _bears[bearId];
        if (bear.status != BearStatus.Open || block.timestamp >= bear.closesAt) revert CaseNotOpen(bearId);
        if (bear.depositor == msg.sender) revert OwnBear(bearId);
    }

    /// @dev A finished comparison that is still its bear's latest and not yet answered.
    function _awaiting(uint256 matchId) private view returns (Comparison storage comparison, Bear storage bear) {
        comparison = _matches[matchId];
        bear = _bears[comparison.bearId];
        bool waiting = bear.status == BearStatus.Arriving || bear.status == BearStatus.Closing;
        if (!waiting || bear.matchId != matchId || comparison.deadline == 0) revert NotPending(matchId);
    }

    function _openCase(uint256 bearId, Bear storage bear) private {
        bear.status = BearStatus.Open;
        bear.closesAt = uint48(block.timestamp) + caseDuration;
        emit CaseOpened(bearId, bear.closesAt);
    }

    function _sendHome(uint256 bearId, Bear storage bear) private {
        bear.status = BearStatus.Left;
        _colors[bear.color] = 0;
        _relistableAt[_positionKey(bear.positionType, bear.positionId)] = uint48(block.timestamp) + RELIST_DELAY;
        _types[bear.positionType].adapter.collection().transferFrom(address(this), bear.depositor, bear.positionId);
        emit BearLeft(bearId);
    }

    /// @dev By collection and not by type, so one position cannot come back early under a second type.
    function _positionKey(uint8 positionType, uint256 positionId) private view returns (bytes32) {
        if (positionType >= _types.length) revert UnknownPositionType(positionType);
        return keccak256(abi.encode(_types[positionType].adapter.collection(), positionId));
    }

    function _share(uint256 worth, uint16 bps) private pure returns (uint256) {
        return (worth * bps) / 10_000;
    }

    /// @dev Records a claw's encrypted percentage and locks its money.
    function _seal(
        ClawOffer storage claw,
        externalEuint8 percent,
        externalEuint64 amount,
        bytes calldata inputProof
    ) private {
        claw.percent = _checkedPercent(FHE.fromExternal(percent, inputProof));
        claw.money = _lock(FHE.fromExternal(amount, inputProof));
        FHE.allowThis(claw.percent);
        FHE.allow(claw.percent, msg.sender);
        FHE.allowThis(claw.money);
        FHE.allow(claw.money, msg.sender);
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

    /// @dev The bonding curve: the fee for one more claw when `hung` were hung in the past 24 hours.
    function _curveFee(uint256 hung) private view returns (uint256) {
        uint256 place = hung + 1;
        if (place <= FLAT_CLAWS) return clawFee;
        return clawFee + ((place - FLAT_CLAWS) * clawFee) / CURVE_STEP;
    }

    /// @dev The first rail place whose claw has not expired. Claws all live equally long and are added in order, so
    ///      a binary search finds it however many came before.
    function _firstLive() private view returns (uint256 low) {
        low = _railHead;
        uint256 high = _rail.length;
        while (low < high) {
            uint256 middle = (low + high) / 2;
            if (block.timestamp >= _claws[_rail[middle]].expiresAt) low = middle + 1;
            else high = middle;
        }
    }

    /// @dev Moves past the expired claws at the front of the rail. Their money waits to be withdrawn.
    function _dropExpired() private {
        _railHead = _firstLive();
    }

    function _closeClaw(uint256 clawId, ClawOffer storage claw) private {
        claw.held = false;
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

    /// @dev Ranks the next batch of the claws that were waiting when the bear arrived. After the last, the result is
    ///      published, or the case opens if no claw could take the bear at all.
    function _compareWaiting(uint256 bearId, Bear storage bear) private {
        uint256[] memory found = new uint256[](batchSize);
        uint256 count = 0;
        uint256 next = _next;
        uint256 stop = next + SCAN;
        if (stop > _end) stop = _end;
        while (next < stop && count < batchSize) {
            uint256 clawId = _rail[next++];
            if (_canTake(_claws[clawId], bear)) found[count++] = clawId;
        }
        _next = next;

        uint256 matchId = bear.matchId;
        if (count != 0) {
            assembly ("memory-safe") {
                mstore(found, count)
            }
            _rank(matchId, found);
        }
        if (next < _end) return;
        if (_matches[matchId].clawIds.length == 0) {
            pendingMatch = 0;
            _openCase(bearId, bear);
        } else {
            _publish(matchId);
        }
    }

    /// @dev Judged as of the bear's arrival, so it does not matter how long the batches take.
    function _canTake(ClawOffer storage claw, Bear storage bear) private view returns (bool) {
        return
            claw.held &&
            bear.arrivedAt < claw.expiresAt &&
            claw.owner != bear.depositor &&
            claw.maxRisk >= bear.risk &&
            claw.types > bear.positionType;
    }

    function _startMatch(uint256 bearId, uint64 worth) private returns (uint256 matchId) {
        matchId = ++matchCount;
        Comparison storage comparison = _matches[matchId];
        comparison.bearId = bearId;
        comparison.worth = worth;
        comparison.winner = FHE.asEuint32(0);
        _best[matchId] = FHE.asEuint8(0);
        FHE.allowThis(comparison.winner);
        FHE.allowThis(_best[matchId]);
        _bears[bearId].matchId = matchId;
    }

    /// @dev Branch-free. A claw qualifies if its percentage meets the minimum and its money covers the price. The
    ///      highest qualifying percentage wins, and only a strictly higher one displaces an older claw, so claws must
    ///      come oldest first, within a batch and from one batch to the next.
    function _rank(uint256 matchId, uint256[] memory clawIds) private {
        Comparison storage comparison = _matches[matchId];
        euint8 minimum = _bears[comparison.bearId].minimum;
        uint64 onePercent = comparison.worth / 100;
        euint8 best = _best[matchId];
        euint32 winner = comparison.winner;

        for (uint256 i = 0; i < clawIds.length; i++) {
            ClawOffer storage claw = _claws[clawIds[i]];
            claw.matchId = matchId;
            comparison.clawIds.push(clawIds[i]);
            ebool covered = FHE.ge(claw.money, _price(claw.percent, onePercent));
            ebool qualifies = FHE.and(FHE.ge(claw.percent, minimum), covered);
            ebool leads = FHE.and(qualifies, FHE.gt(claw.percent, best));
            best = FHE.select(leads, claw.percent, best);
            // 1 + the claw's index in `clawIds`.
            winner = FHE.select(leads, FHE.asEuint32(uint32(comparison.clawIds.length)), winner);
        }

        _best[matchId] = best;
        comparison.winner = winner;
        FHE.allowThis(best);
        FHE.allowThis(winner);
    }

    function _publish(uint256 matchId) private {
        Comparison storage comparison = _matches[matchId];
        FHE.makePubliclyDecryptable(comparison.winner);
        comparison.deadline = uint48(block.timestamp) + revealTimeout;
        emit Compared(matchId, comparison.bearId, comparison.clawIds.length, FHE.toBytes32(comparison.winner));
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
        claw.held = false;

        _send(bear.depositor, FHE.sub(price, fee));
        _send(treasury, FHE.asEuint64(fee));
        _send(buyer, FHE.sub(claw.money, price));
        _types[bear.positionType].adapter.collection().transferFrom(address(this), buyer, bear.positionId);
    }
}
