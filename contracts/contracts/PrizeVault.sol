// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IPrizeVault} from "./interfaces/IPrizeVault.sol";

/// @title PrizeVault
/// @notice The Sponsored machine's treasury. A depositor stocks each of a machine's five bears with an encrypted
///         amount of prize shares. Which bears are stocked is public, the amounts are not, so nobody can wait for
///         the best position to come within reach. ClawArena pays the winner the position behind the bear they
///         captured and sends every match's entry fees here, to be split 60/30/10.
///
/// @dev Trust model. The vault has no owner and no admin path to funds. ClawArena is the only caller of
///      `register`, `payWinner` and `creditFees`, and it calls `payWinner` only after a verified decryption.
///      The depositor can stock and read their own positions, nothing more. Fee splits are public to call.
contract PrizeVault is ZamaEthereumConfig, ReentrancyGuard, IPrizeVault {
    uint8 public constant SLOTS = 5;

    struct Machine {
        address depositor;
        bool[5] stocked;
        // Encrypted prize behind each bear. After a payout this is the unpaid remainder, normally zero.
        euint64[5] amount;
        // A second position waiting behind each bear, which moves up when the first is won.
        bool[5] reserved;
        euint64[5] reserve;
        // Entry fees collected and not yet split.
        euint64 fees;
    }

    address public immutable arena;
    IERC7984 public immutable prizeToken;
    IERC7984 public immutable feeToken;
    /// @notice Receives the protocol's 30% of entry fees.
    address public immutable protocol;
    /// @notice Receives the rewards pool's 10% of entry fees.
    address public immutable rewardsPool;

    mapping(uint8 machineId => Machine machine) private _machines;

    event MachineRegistered(uint8 indexed machineId, address indexed depositor);
    /// @dev Carries no amount.
    event SlotStocked(uint8 indexed machineId, uint8 indexed slot);
    /// @dev Carries no amount.
    event SlotReserved(uint8 indexed machineId, uint8 indexed slot);
    event PrizePaid(uint8 indexed machineId, uint8 indexed slot, address indexed winner);
    event FeesSplit(uint8 indexed machineId);

    error NotArena(address caller);
    error UnknownMachine(uint8 machineId);
    error AlreadyRegistered(uint8 machineId);
    error NotDepositor(address caller);
    error InvalidSlot(uint8 slot);
    error SlotAlreadyStocked(uint8 machineId, uint8 slot);
    error SlotNotStocked(uint8 machineId, uint8 slot);
    error NoFees(uint8 machineId);
    error ZeroAddress();

    modifier onlyArena() {
        if (msg.sender != arena) revert NotArena(msg.sender);
        _;
    }

    constructor(address arena_, IERC7984 prizeToken_, IERC7984 feeToken_, address protocol_, address rewardsPool_) {
        if (arena_ == address(0) || protocol_ == address(0) || rewardsPool_ == address(0)) revert ZeroAddress();
        arena = arena_;
        prizeToken = prizeToken_;
        feeToken = feeToken_;
        protocol = protocol_;
        rewardsPool = rewardsPool_;
    }

    // ───────────────────────────── Setup ─────────────────────────────

    /// @inheritdoc IPrizeVault
    function register(uint8 machineId, address depositor) external onlyArena {
        if (depositor == address(0)) revert ZeroAddress();
        Machine storage m = _machines[machineId];
        if (m.depositor != address(0)) revert AlreadyRegistered(machineId);
        m.depositor = depositor;
        emit MachineRegistered(machineId, depositor);
    }

    // ──────────────────────────── Depositor ──────────────────────────

    /// @notice Stocks a bear with an encrypted amount of prize shares, pulled from the depositor, who must have set
    ///         this vault as an operator of the prize token. An empty bear is filled. A bear that is already stocked
    ///         takes one reserve position, which moves up when the first is won so the machine stays open.
    ///         Restocking adds to whatever the last payout left behind.
    /// @dev The amount that actually moved is stored, not the amount requested, because an ERC-7984 transfer moves
    ///      0 when the balance is too low instead of reverting. A short stock therefore leaves a bear that is
    ///      public as stocked but worth less than intended. Only the depositor can see the amount and fix it.
    function stock(
        uint8 machineId,
        uint8 slot,
        externalEuint64 amount,
        bytes calldata inputProof
    ) external nonReentrant {
        Machine storage m = _machine(machineId);
        if (msg.sender != m.depositor) revert NotDepositor(msg.sender);
        if (slot < 1 || slot > SLOTS) revert InvalidSlot(slot);
        uint256 i = slot - 1;
        bool toReserve = m.stocked[i];
        if (toReserve && m.reserved[i]) revert SlotAlreadyStocked(machineId, slot);

        euint64 requested = FHE.fromExternal(amount, inputProof);
        FHE.allowTransient(requested, address(prizeToken));
        euint64 moved = prizeToken.confidentialTransferFrom(msg.sender, address(this), requested);

        if (toReserve) {
            m.reserve[i] = moved;
            m.reserved[i] = true;
            _keep(moved, m.depositor);
            emit SlotReserved(machineId, slot);
        } else {
            euint64 previous = m.amount[i];
            euint64 total = FHE.isInitialized(previous) ? FHE.add(previous, moved) : moved;
            m.amount[i] = total;
            m.stocked[i] = true;
            _keep(total, m.depositor);
            emit SlotStocked(machineId, slot);
        }
    }

    // ───────────────────────────── ClawArena ─────────────────────────

    /// @inheritdoc IPrizeVault
    function payWinner(uint8 machineId, uint8 slot, address winner, ebool eligible) external onlyArena nonReentrant {
        Machine storage m = _machine(machineId);
        if (slot < 1 || slot > SLOTS) revert InvalidSlot(slot);
        uint256 i = slot - 1;
        if (!m.stocked[i]) revert SlotNotStocked(machineId, slot);

        // Branch-free: an ineligible winner is paid zero and the position stays behind the empty bear.
        euint64 position = m.amount[i];
        euint64 payout = FHE.select(eligible, position, FHE.asEuint64(0));
        euint64 remainder = FHE.sub(position, payout);

        euint64 left = remainder;
        if (m.reserved[i]) {
            left = FHE.add(remainder, m.reserve[i]);
            m.reserved[i] = false;
        } else {
            m.stocked[i] = false;
        }
        m.amount[i] = left;
        _keep(left, m.depositor);

        FHE.allowTransient(payout, address(prizeToken));
        prizeToken.confidentialTransfer(winner, payout);

        emit PrizePaid(machineId, slot, winner);
    }

    /// @inheritdoc IPrizeVault
    function creditFees(uint8 machineId, euint64 amount) external onlyArena {
        Machine storage m = _machine(machineId);
        euint64 previous = m.fees;
        euint64 total = FHE.isInitialized(previous) ? FHE.add(previous, amount) : amount;
        m.fees = total;
        FHE.allowThis(total);
    }

    // ──────────────────────────────── Fees ───────────────────────────

    /// @notice Pays out the machine's collected entry fees: 60% to the depositor, 30% to the protocol and 10% to the
    ///         rewards pool. Anyone may call. Amounts stay encrypted.
    /// @dev Integer shares: the rewards pool gets a tenth, the protocol three tenths, and the depositor the rest,
    ///      so rounding dust (under 10 units) goes to the depositor and nothing is left behind.
    function splitFees(uint8 machineId) external nonReentrant {
        Machine storage m = _machine(machineId);
        euint64 fees = m.fees;
        if (!FHE.isInitialized(fees)) revert NoFees(machineId);
        m.fees = euint64.wrap(bytes32(0));

        euint64 tenth = FHE.div(fees, 10);
        euint64 rewards = tenth;
        euint64 protocolShare = FHE.mul(tenth, 3);
        euint64 depositorShare = FHE.sub(fees, FHE.add(protocolShare, rewards));

        _payFee(m.depositor, depositorShare);
        _payFee(protocol, protocolShare);
        _payFee(rewardsPool, rewards);

        emit FeesSplit(machineId);
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @inheritdoc IPrizeVault
    function isReady(uint8 machineId) external view returns (bool) {
        Machine storage m = _machines[machineId];
        if (m.depositor == address(0)) return false;
        for (uint256 i = 0; i < SLOTS; i++) {
            if (!m.stocked[i]) return false;
        }
        return true;
    }

    function depositorOf(uint8 machineId) external view returns (address) {
        return _machine(machineId).depositor;
    }

    /// @notice Which of the five bears are stocked. Public by design.
    function stockedSlots(uint8 machineId) external view returns (bool[5] memory) {
        return _machine(machineId).stocked;
    }

    /// @notice Which bears have a reserve position waiting. Public by design.
    function reservedSlots(uint8 machineId) external view returns (bool[5] memory) {
        return _machine(machineId).reserved;
    }

    /// @notice Encrypted amount behind a bear. Only the depositor can decrypt it.
    function amountHandle(uint8 machineId, uint8 slot) external view returns (euint64) {
        if (slot < 1 || slot > SLOTS) revert InvalidSlot(slot);
        return _machine(machineId).amount[slot - 1];
    }

    /// @notice Encrypted fees waiting to be split. Readable by no one until they are paid out.
    function feesHandle(uint8 machineId) external view returns (euint64) {
        return _machine(machineId).fees;
    }

    // ───────────────────────────── Internals ─────────────────────────

    function _machine(uint8 machineId) private view returns (Machine storage m) {
        m = _machines[machineId];
        if (m.depositor == address(0)) revert UnknownMachine(machineId);
    }

    function _keep(euint64 amount, address depositor) private {
        FHE.allowThis(amount);
        FHE.allow(amount, depositor);
    }

    function _payFee(address to, euint64 amount) private {
        FHE.allowTransient(amount, address(feeToken));
        feeToken.confidentialTransfer(to, amount);
    }
}
