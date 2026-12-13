// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPositionAdapter} from "./interfaces/IPositionAdapter.sol";
import {TestLoan} from "./mocks/TestLoan.sol";

/// @title TestLoanAdapter
/// @notice Reads a TestLoan position for YieldCatcher. The risk level comes from how far the collateral can fall
///         before liquidation: under 25% is high, under 50% medium, and anything more is low.
contract TestLoanAdapter is IPositionAdapter {
    uint256 private constant MEDIUM_FROM_BPS = 2_500;
    uint256 private constant LOW_FROM_BPS = 5_000;

    TestLoan public immutable loans;

    constructor(TestLoan loans_) {
        loans = loans_;
    }

    /// @inheritdoc IPositionAdapter
    function collection() external view returns (IERC721) {
        return loans;
    }

    /// @inheritdoc IPositionAdapter
    function assess(uint256 positionId) external view returns (uint256 worth, uint8 risk, uint16 roomBps) {
        TestLoan.Loan memory loan = loans.loanOf(positionId);
        if (loan.liquidated || loans.liquidatable(positionId)) return (0, 0, 0);
        uint256 value = loans.valueOf(positionId);
        if (value == 0) return (0, 0, 0);

        uint256 floor = (uint256(loan.debt) * loans.LIQUIDATION_RATIO_BPS()) / 10_000;
        uint256 room = ((value - floor) * 10_000) / value;
        worth = value - loan.debt;
        roomBps = uint16(room);
        if (room >= LOW_FROM_BPS) risk = 1;
        else if (room >= MEDIUM_FROM_BPS) risk = 2;
        else risk = 3;
    }
}
