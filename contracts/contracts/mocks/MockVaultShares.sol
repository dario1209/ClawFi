// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title MockVaultShares
/// @notice A plain ERC-4626 vault over the test asset. Its shares are the yield position that PrizeShares wraps
///         and PrizeVault stocks behind each bear. Test network only.
contract MockVaultShares is ERC4626 {
    constructor(IERC20 asset_) ERC20("ClawFi test vault shares", "cfSHARE") ERC4626(asset_) {}
}
