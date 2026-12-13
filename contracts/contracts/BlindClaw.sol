// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint16, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title BlindClaw
/// @notice A two-player claw machine with no dice. Each player secretly shares 100 points of grip between five bears.
///         Each bear goes to the claw with more grip on it, and whoever takes more bears wins the pot. Grip stays
///         encrypted for good. Only which side took each bear is ever made public.
///
///         A match takes one step from each side: the first player posts a sealed split, the second answers with
///         theirs, and the same call works out who took what. The payout follows the network's verified decryption.
///
///         Every match costs the same fixed entry in the chosen token. The winner gets both entries less a fee to
///         the treasury. A level result returns both entries and takes no fee.
///
/// @dev Trust model. There is no owner and no admin path to funds. The tokens, entries, treasury and timeout are fixed
///      at deployment.
contract BlindClaw is ZamaEthereumConfig, ReentrancyGuard {
    uint8 public constant BEARS = 5;
    uint8 public constant BUDGET = 100;
    /// @notice The treasury's share of a won pot, in hundredths of a percent.
    uint16 public constant FEE_BPS = 500;

    enum Status {
        None,
        Open, // a sealed split waiting for an opponent
        Resolving, // answered and worked out, waiting for the verified decryption
        Settled,
        Cancelled
    }

    struct Match {
        address ownerA;
        address ownerB;
        uint8 token;
        Status status;
        uint48 deadline;
        /// @dev One bit for each bear a side took, set once settled.
        uint8 takenA;
        uint8 takenB;
        /// @dev What actually moved into the machine, which is 0 when a player could not pay.
        euint64 paidA;
        euint64 paidB;
        euint8[5] gripA;
        euint8[5] gripB;
        euint8 maskA;
        euint8 maskB;
    }

    address public immutable treasury;
    uint48 public immutable decryptTimeout;

    IERC7984[] private _tokens;
    uint64[] private _entries;

    uint256 public matchCount;
    mapping(uint256 matchId => Match record) private _matches;
    mapping(uint8 token => uint256[] matchIds) private _open;
    mapping(uint256 matchId => uint256 index) private _openIndex;
    mapping(address player => uint256[] matchIds) private _history;

    event Opened(uint256 indexed matchId, address indexed player, uint8 indexed token);
    /// @dev Carries the two handles to decrypt, so a client needs no further read.
    event Answered(uint256 indexed matchId, address indexed player, bytes32 takenA, bytes32 takenB);
    /// @dev `winner` is the zero address when the result is level.
    event Settled(uint256 indexed matchId, address indexed winner, uint8 takenA, uint8 takenB);
    event Cancelled(uint256 indexed matchId);

    error InvalidSetup();
    error UnknownToken(uint8 token);
    error UnknownMatch(uint256 matchId);
    error WrongStatus(Status status);
    error OwnMatch();
    error NotYours();
    error TooEarly(uint48 deadline);

    /// @param tokens_ Confidential tokens that can be played with.
    /// @param entries_ The fixed entry in each, in the token's base units, in the same order.
    constructor(IERC7984[] memory tokens_, uint64[] memory entries_, address treasury_, uint48 decryptTimeout_) {
        if (tokens_.length == 0 || tokens_.length != entries_.length || treasury_ == address(0)) revert InvalidSetup();
        for (uint256 i = 0; i < tokens_.length; i++) {
            if (address(tokens_[i]) == address(0) || entries_[i] == 0) revert InvalidSetup();
        }
        _tokens = tokens_;
        _entries = entries_;
        treasury = treasury_;
        decryptTimeout = decryptTimeout_;
    }

    // ─────────────────────────── Playing ───────────────────────────
    // The caller must first have made this contract an operator of the token.

    /// @notice Posts a sealed split and pays the entry, and waits for someone to answer.
    function open(
        uint8 token,
        externalEuint8[5] calldata grip,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 matchId) {
        if (token >= _tokens.length) revert UnknownToken(token);
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.ownerA = msg.sender;
        m.token = token;
        m.status = Status.Open;
        m.paidA = _take(token);
        _seal(m.gripA, grip, inputProof);

        _open[token].push(matchId);
        _openIndex[matchId] = _open[token].length - 1;
        _history[msg.sender].push(matchId);
        emit Opened(matchId, msg.sender, token);
    }

    /// @notice Answers a waiting split. Who took which bear is worked out and marked for decryption in this call.
    function answer(uint256 matchId, externalEuint8[5] calldata grip, bytes calldata inputProof) external nonReentrant {
        Match storage m = _match(matchId);
        if (m.status != Status.Open) revert WrongStatus(m.status);
        if (msg.sender == m.ownerA) revert OwnMatch();
        _close(m.token, matchId);
        m.ownerB = msg.sender;
        m.status = Status.Resolving;
        m.deadline = uint48(block.timestamp) + decryptTimeout;
        m.paidB = _take(m.token);
        _seal(m.gripB, grip, inputProof);
        _history[msg.sender].push(matchId);
        _compare(m);
        emit Answered(matchId, msg.sender, FHE.toBytes32(m.maskA), FHE.toBytes32(m.maskB));
    }

    /// @notice Pays out an answered match. Anyone may submit the decryption result; it is accepted only with a valid
    ///         proof for exactly the handles stored when the match was answered.
    function finalize(
        uint256 matchId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external nonReentrant {
        Match storage m = _match(matchId);
        if (m.status != Status.Resolving) revert WrongStatus(m.status);

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(m.maskA);
        handles[1] = FHE.toBytes32(m.maskB);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        (uint8 takenA, uint8 takenB) = abi.decode(abiEncodedCleartexts, (uint8, uint8));

        m.status = Status.Settled;
        m.takenA = takenA;
        m.takenB = takenB;

        uint8 bearsA = _count(takenA);
        uint8 bearsB = _count(takenB);
        address winner;
        if (bearsA > bearsB) winner = m.ownerA;
        else if (bearsB > bearsA) winner = m.ownerB;

        if (winner == address(0)) {
            _refund(m.token, m.ownerA, m.paidA);
            _refund(m.token, m.ownerB, m.paidB);
        } else {
            // A bear is only ever taken when both paid in full, so the pot is exactly two entries.
            uint64 pot = 2 * _entries[m.token];
            uint64 fee = uint64((uint256(pot) * FEE_BPS) / 10_000);
            _pay(m.token, winner, pot - fee);
            _pay(m.token, treasury, fee);
        }
        emit Settled(matchId, winner, takenA, takenB);
    }

    /// @notice Returns entries. The first player may take back an unanswered split at any time. An answered match
    ///         that is not paid out before the decryption deadline can be cancelled by either side.
    function cancel(uint256 matchId) external nonReentrant {
        Match storage m = _match(matchId);
        if (m.status == Status.Open) {
            if (msg.sender != m.ownerA) revert NotYours();
            _close(m.token, matchId);
            m.status = Status.Cancelled;
            _refund(m.token, m.ownerA, m.paidA);
        } else if (m.status == Status.Resolving) {
            if (msg.sender != m.ownerA && msg.sender != m.ownerB) revert NotYours();
            if (block.timestamp < m.deadline) revert TooEarly(m.deadline);
            m.status = Status.Cancelled;
            _refund(m.token, m.ownerA, m.paidA);
            _refund(m.token, m.ownerB, m.paidB);
        } else {
            revert WrongStatus(m.status);
        }
        emit Cancelled(matchId);
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @notice What can be played with, and the entry in each.
    function tokens() external view returns (IERC7984[] memory, uint64[] memory) {
        return (_tokens, _entries);
    }

    function matchInfo(
        uint256 matchId
    )
        external
        view
        returns (
            address ownerA,
            address ownerB,
            uint8 token,
            Status status,
            uint48 deadline,
            uint8 takenA,
            uint8 takenB
        )
    {
        Match storage m = _match(matchId);
        return (m.ownerA, m.ownerB, m.token, m.status, m.deadline, m.takenA, m.takenB);
    }

    /// @notice The handles to decrypt for an answered match.
    function takenHandles(uint256 matchId) external view returns (bytes32 takenA, bytes32 takenB) {
        Match storage m = _match(matchId);
        return (FHE.toBytes32(m.maskA), FHE.toBytes32(m.maskB));
    }

    /// @notice A player's own split, encrypted. Only that player can decrypt it.
    function gripsOf(uint256 matchId, address player) external view returns (euint8[5] memory) {
        Match storage m = _match(matchId);
        if (player == m.ownerA) return m.gripA;
        if (player != m.ownerB) revert NotYours();
        return m.gripB;
    }

    /// @notice Splits waiting for an opponent in a token.
    function openMatches(uint8 token) external view returns (uint256[] memory) {
        return _open[token];
    }

    /// @notice Every match a player has been in, oldest first.
    function matchesOf(address player) external view returns (uint256[] memory) {
        return _history[player];
    }

    // ─────────────────────────── Internals ───────────────────────────

    /// @dev Takes the entry from the caller and returns what moved: the entry, or 0 when the balance is short,
    ///      because an ERC-7984 transfer does not revert.
    function _take(uint8 token) private returns (euint64 moved) {
        IERC7984 asset = _tokens[token];
        euint64 entry = FHE.asEuint64(_entries[token]);
        FHE.allowTransient(entry, address(asset));
        moved = asset.confidentialTransferFrom(msg.sender, address(this), entry);
        FHE.allowThis(moved);
    }

    /// @dev Stores a split. One that spends more than the budget is replaced by no grip at all, without a branch,
    ///      so breaking the rule loses and reveals nothing.
    function _seal(euint8[5] storage stored, externalEuint8[5] calldata sealed_, bytes calldata inputProof) private {
        euint8[5] memory grip;
        euint16 spent = FHE.asEuint16(0);
        for (uint256 i = 0; i < BEARS; i++) {
            grip[i] = FHE.fromExternal(sealed_[i], inputProof);
            spent = FHE.add(spent, FHE.asEuint16(grip[i]));
        }
        ebool within = FHE.le(spent, BUDGET);
        euint8 none = FHE.asEuint8(0);
        for (uint256 i = 0; i < BEARS; i++) {
            euint8 kept = FHE.select(within, grip[i], none);
            stored[i] = kept;
            FHE.allowThis(kept);
            FHE.allow(kept, msg.sender);
        }
    }

    /// @dev Marks the bears each side took. With either entry unpaid nothing is taken, which reads as level.
    function _compare(Match storage m) private {
        euint64 entry = FHE.asEuint64(_entries[m.token]);
        ebool paid = FHE.and(FHE.eq(m.paidA, entry), FHE.eq(m.paidB, entry));
        euint8 none = FHE.asEuint8(0);
        euint8 maskA = none;
        euint8 maskB = none;
        for (uint256 i = 0; i < BEARS; i++) {
            uint8 bit = uint8(1 << i);
            maskA = FHE.add(maskA, FHE.select(FHE.gt(m.gripA[i], m.gripB[i]), FHE.asEuint8(bit), none));
            maskB = FHE.add(maskB, FHE.select(FHE.gt(m.gripB[i], m.gripA[i]), FHE.asEuint8(bit), none));
        }
        maskA = FHE.select(paid, maskA, none);
        maskB = FHE.select(paid, maskB, none);
        m.maskA = maskA;
        m.maskB = maskB;
        FHE.allowThis(maskA);
        FHE.allowThis(maskB);
        FHE.makePubliclyDecryptable(maskA);
        FHE.makePubliclyDecryptable(maskB);
    }

    function _refund(uint8 token, address to, euint64 amount) private {
        IERC7984 asset = _tokens[token];
        FHE.allowTransient(amount, address(asset));
        asset.confidentialTransfer(to, amount);
    }

    function _pay(uint8 token, address to, uint64 amount) private {
        _refund(token, to, FHE.asEuint64(amount));
    }

    function _close(uint8 token, uint256 matchId) private {
        uint256[] storage open_ = _open[token];
        uint256 index = _openIndex[matchId];
        uint256 last = open_[open_.length - 1];
        open_[index] = last;
        _openIndex[last] = index;
        open_.pop();
        delete _openIndex[matchId];
    }

    function _match(uint256 matchId) private view returns (Match storage m) {
        m = _matches[matchId];
        if (m.status == Status.None) revert UnknownMatch(matchId);
    }

    function _count(uint8 mask) private pure returns (uint8 count) {
        for (uint8 i = 0; i < BEARS; i++) {
            count += (mask >> i) & 1;
        }
    }
}
