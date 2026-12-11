// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @notice The slice of AgentRegistry that ClawArena depends on.
interface IAgentRegistry {
    /// @notice Owner of an agent. Reverts if the agent does not exist.
    function ownerOf(uint256 agentId) external view returns (address);

    /// @notice True if `account` is the agent's owner or its authorised operator.
    function isAuthorized(uint256 agentId, address account) external view returns (bool);
}
