// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title TCIL (THE·CLAW·IS·LAW)
/// @notice Confidential token used for wagers and entry fees. Balances and transfer amounts are
///         encrypted (ERC-7984). Test supply: anyone may claim a starter amount once per cooldown,
///         so the game can onboard players with no setup.
contract TCIL is ZamaEthereumConfig, ERC7984 {
    /// @notice Starter amount minted per claim (6 decimals, so 1,000 TCIL).
    uint64 public constant CLAIM_AMOUNT = 1_000_000_000;
    /// @notice Minimum time between two claims from the same address.
    uint256 public constant CLAIM_COOLDOWN = 1 days;

    mapping(address account => uint256 timestamp) public lastClaim;

    error ClaimTooSoon(uint256 availableAt);

    constructor() ERC7984(unicode"THE·CLAW·IS·LAW", "TCIL", "") {}

    /// @notice Mints the starter amount to the caller.
    function claim() external {
        uint256 availableAt = lastClaim[msg.sender] + CLAIM_COOLDOWN;
        if (lastClaim[msg.sender] != 0 && block.timestamp < availableAt) revert ClaimTooSoon(availableAt);
        lastClaim[msg.sender] = block.timestamp;
        _mint(msg.sender, FHE.asEuint64(CLAIM_AMOUNT));
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
