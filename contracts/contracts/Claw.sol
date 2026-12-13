// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title Claw ($CLAW)
/// @notice Confidential token used for wagers and entry fees. Balances and transfer amounts are
///         encrypted (ERC-7984). Test supply: anyone may claim a starter amount once per cooldown,
///         so the game can onboard players with no setup.
contract Claw is ZamaEthereumConfig, ERC7984 {
    /// @notice Starter amount minted per claim (6 decimals, so 1,000 CLAW).
    uint64 public constant CLAIM_AMOUNT = 1_000_000_000;
    /// @notice Minimum time between two claims from the same address.
    uint256 public constant CLAIM_COOLDOWN = 1 days;

    mapping(address account => uint256 timestamp) public lastClaim;

    /// @notice The ClawArena, which may move a player's stake without a separate approval. It only ever does so
    ///         for a call made by the player, their agent's operator, or their autoplay operator within its limits.
    address public arena;
    /// @notice The house player. It may claim without waiting, so the computer opponent never runs out of coins.
    address public house;
    address private immutable _deployer;

    error ClaimTooSoon(uint256 availableAt);
    error ArenaAlreadySet();
    error HouseAlreadySet();
    error NotDeployer(address caller);

    constructor() ERC7984("Claw", "CLAW", "") {
        _deployer = msg.sender;
    }

    /// @notice Names the arena, once. Configuration only: nothing else about the token can be changed.
    function setArena(address arena_) external {
        if (msg.sender != _deployer) revert NotDeployer(msg.sender);
        if (arena != address(0)) revert ArenaAlreadySet();
        arena = arena_;
    }

    /// @notice Names the house player, once. Configuration only.
    function setHouse(address house_) external {
        if (msg.sender != _deployer) revert NotDeployer(msg.sender);
        if (house != address(0)) revert HouseAlreadySet();
        house = house_;
    }

    /// @inheritdoc ERC7984
    function isOperator(address holder, address spender) public view override returns (bool) {
        return (spender != address(0) && spender == arena) || super.isOperator(holder, spender);
    }

    /// @notice Mints the starter amount to the caller.
    function claim() external {
        claimFor(msg.sender);
    }

    /// @notice Mints the starter amount to `account`, so a new player can be set up without sending anything.
    ///         Anyone may call: the coins only ever go to `account`.
    function claimFor(address account) public {
        uint256 availableAt = lastClaim[account] + CLAIM_COOLDOWN;
        if (account != house && lastClaim[account] != 0 && block.timestamp < availableAt) {
            revert ClaimTooSoon(availableAt);
        }
        lastClaim[account] = block.timestamp;
        _mint(account, FHE.asEuint64(CLAIM_AMOUNT));
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
