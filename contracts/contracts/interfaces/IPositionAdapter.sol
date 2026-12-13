// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @notice Tells YieldCatcher what one type of position is worth and how safe it is. One adapter per type, so a new
///         type of position is added without changing how claws work.
interface IPositionAdapter {
    /// @notice The collection whose token ids are this type's positions.
    function collection() external view returns (IERC721);

    /// @notice What a position is worth and how safe it is, now.
    /// @return worth What is left after the debt, in the payment token's base units.
    /// @return risk 1 low, 2 medium, 3 high.
    /// @return roomBps How far the asset can fall before liquidation, in basis points.
    /// @dev All three are 0 for a position that is closed, liquidated or open to liquidation.
    function assess(uint256 positionId) external view returns (uint256 worth, uint8 risk, uint16 roomBps);
}
