// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
// solhint-disable-next-line max-line-length
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";

/// @title PrizeShares
/// @notice Confidential (ERC-7984) wrapper over ERC-4626 vault shares. The Sponsored machine's prizes are held
///         in this token so the amount behind each bear, and the winner's payout transfer, stay encrypted.
///         Wrapping and unwrapping are the only public steps: they move the underlying shares in the clear.
contract PrizeShares is ZamaEthereumConfig, ERC7984ERC20Wrapper {
    constructor(IERC20 shares) ERC7984(unicode"ClawFi prize shares", "cfPRIZE", "") ERC7984ERC20Wrapper(shares) {}
}
