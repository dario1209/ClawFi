// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockYieldAsset
/// @notice Test-network asset that stands in for a yield-bearing deposit. Anyone may mint. Never deploy where
///         the token has value.
contract MockYieldAsset is ERC20 {
    constructor() ERC20("ClawFi test asset", "cfUSD") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
