// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title TestLoan
/// @notice Test network only. A loan position that can change owner: locked collateral with a debt against it. The
///         debt can be repaid, the collateral unlocks after a date, and the position can be liquidated if the
///         collateral's price falls. The price is set by the deployer, standing in for a price feed.
///
/// @dev Nothing is lent: opening a position only records its debt. Repayments stay in this contract. Never deploy
///      where the tokens have value.
contract TestLoan is ERC721, Ownable {
    using SafeERC20 for IERC20;

    /// @notice A position can be liquidated once its collateral is worth no more than 110% of its debt.
    uint256 public constant LIQUIDATION_RATIO_BPS = 11_000;
    /// @dev Price and collateral both use 6 decimals.
    uint256 private constant ONE = 1e6;

    struct Loan {
        uint128 collateral;
        uint128 debt;
        uint48 unlockAt;
        bool liquidated;
    }

    IERC20 public immutable collateralToken;
    IERC20 public immutable debtToken;
    /// @notice The price of one whole collateral token, in the debt token's base units.
    uint256 public price = ONE;
    uint256 public loanCount;
    mapping(uint256 id => Loan loan) private _loans;

    event Opened(uint256 indexed id, address indexed owner, uint128 collateral, uint128 debt, uint48 unlockAt);
    event Repaid(uint256 indexed id, uint256 amount, uint256 left);
    event Liquidated(uint256 indexed id, address indexed liquidator, uint256 seized);
    event Closed(uint256 indexed id);
    event PriceSet(uint256 price);

    error Unhealthy();
    error Healthy();
    error NotHolder();
    error StillLocked(uint48 unlockAt);
    error StillInDebt(uint256 debt);

    constructor(IERC20 collateral_, IERC20 debt_) ERC721("ClawFi test loan", "cfLOAN") Ownable(msg.sender) {
        collateralToken = collateral_;
        debtToken = debt_;
    }

    function setPrice(uint256 price_) external onlyOwner {
        price = price_;
        emit PriceSet(price_);
    }

    /// @notice Locks `collateral` for `lockSeconds` with `debt` against it. The caller receives the position.
    function open(uint128 collateral, uint128 debt, uint32 lockSeconds) external returns (uint256 id) {
        id = ++loanCount;
        uint48 unlockAt = uint48(block.timestamp) + lockSeconds;
        _loans[id] = Loan(collateral, debt, unlockAt, false);
        if (liquidatable(id)) revert Unhealthy();
        _mint(msg.sender, id);
        collateralToken.safeTransferFrom(msg.sender, address(this), collateral);
        emit Opened(id, msg.sender, collateral, debt, unlockAt);
    }

    /// @notice Pays off up to `amount` of a position's debt. Anyone may, as with a real loan.
    function repay(uint256 id, uint128 amount) external {
        _requireOwned(id);
        Loan storage loan = _loans[id];
        uint128 paid = amount > loan.debt ? loan.debt : amount;
        loan.debt -= paid;
        debtToken.safeTransferFrom(msg.sender, address(this), paid);
        emit Repaid(id, paid, loan.debt);
    }

    /// @notice Closes a position and returns its collateral to the holder, once the debt is repaid and the lock has
    ///         ended. What a liquidation left behind can be taken out at once.
    function withdraw(uint256 id) external {
        if (ownerOf(id) != msg.sender) revert NotHolder();
        Loan memory loan = _loans[id];
        if (loan.debt != 0) revert StillInDebt(loan.debt);
        if (!loan.liquidated && block.timestamp < loan.unlockAt) revert StillLocked(loan.unlockAt);
        delete _loans[id];
        _burn(id);
        collateralToken.safeTransfer(msg.sender, loan.collateral);
        emit Closed(id);
    }

    /// @notice Pays off an unsafe position's debt and takes collateral worth 110% of it. The position stays with its
    ///         holder, holding what is left.
    function liquidate(uint256 id) external {
        _requireOwned(id);
        if (!liquidatable(id)) revert Healthy();
        Loan storage loan = _loans[id];
        uint128 debt = loan.debt;
        uint256 due = (((uint256(debt) * LIQUIDATION_RATIO_BPS) / 10_000) * ONE) / price;
        uint128 seized = due >= loan.collateral ? loan.collateral : uint128(due);
        loan.collateral -= seized;
        loan.debt = 0;
        loan.liquidated = true;
        debtToken.safeTransferFrom(msg.sender, address(this), debt);
        collateralToken.safeTransfer(msg.sender, seized);
        emit Liquidated(id, msg.sender, seized);
    }

    function loanOf(uint256 id) external view returns (Loan memory) {
        return _loans[id];
    }

    /// @notice What the collateral is worth at today's price, in the debt token's base units.
    function valueOf(uint256 id) public view returns (uint256) {
        return (uint256(_loans[id].collateral) * price) / ONE;
    }

    function liquidatable(uint256 id) public view returns (bool) {
        uint256 debt = _loans[id].debt;
        return debt != 0 && valueOf(id) * 10_000 <= debt * LIQUIDATION_RATIO_BPS;
    }
}
