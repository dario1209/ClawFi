// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IAgentRegistry} from "./interfaces/IAgentRegistry.sol";

/// @title AgentRegistry
/// @notice ERC-721 agent identities. An agent has an owner, an optional operator (the runtime or
///         session key that plays on the owner's behalf) and an encrypted strategy config that only
///         the owner and the operator can decrypt.
contract AgentRegistry is ZamaEthereumConfig, ERC721, IAgentRegistry {
    /// @dev Encrypted strategy. All values are 0-100 sliders or an enum index, validated by the runtime.
    struct Strategy {
        euint8 personality;
        euint8 aggression;
        euint8 risk;
    }

    uint256 private _nextId = 1;
    mapping(uint256 agentId => address operator) public operatorOf;
    /// @notice The agent an account plays with: the first one it received and still holds, or 0.
    mapping(address owner => uint256 agentId) public agentOf;
    mapping(uint256 agentId => Strategy strategy) private _strategy;

    event AgentRegistered(uint256 indexed agentId, address indexed owner);
    event OperatorSet(uint256 indexed agentId, address indexed operator);
    event StrategySet(uint256 indexed agentId);

    error NotAgentOwner(uint256 agentId, address caller);

    constructor() ERC721("ClawFi Agent", "CLAWAGENT") {}

    /// @notice Mints a new agent to the caller. Agent ids start at 1, so 0 always means "no agent".
    function registerAgent() external returns (uint256 agentId) {
        agentId = _register(msg.sender);
    }

    /// @notice Mints a new agent to `owner`, so a new player can be set up without sending anything themselves.
    ///         Anyone may call: an unwanted agent is harmless and never replaces the one an account plays with.
    function registerAgentFor(address owner) external returns (uint256 agentId) {
        agentId = _register(owner);
    }

    function _register(address owner) private returns (uint256 agentId) {
        agentId = _nextId++;
        emit AgentRegistered(agentId, owner);
        _safeMint(owner, agentId);
    }

    /// @notice Authorises `operator` to play for the agent. Pass address(0) to revoke.
    ///         Takes effect on the operator's next call. Re-grants decryption of the strategy.
    function setOperator(uint256 agentId, address operator) external {
        _requireOwner(agentId);
        operatorOf[agentId] = operator;
        Strategy storage s = _strategy[agentId];
        if (operator != address(0)) {
            _allowStrategy(s, operator);
        }
        emit OperatorSet(agentId, operator);
    }

    /// @notice Stores the encrypted strategy. Only the owner and the current operator can decrypt it.
    function setStrategy(
        uint256 agentId,
        externalEuint8 personality,
        externalEuint8 aggression,
        externalEuint8 risk,
        bytes calldata inputProof
    ) external {
        _requireOwner(agentId);
        Strategy storage s = _strategy[agentId];
        s.personality = FHE.fromExternal(personality, inputProof);
        s.aggression = FHE.fromExternal(aggression, inputProof);
        s.risk = FHE.fromExternal(risk, inputProof);
        _allowStrategy(s, msg.sender);
        address operator = operatorOf[agentId];
        if (operator != address(0)) _allowStrategy(s, operator);
        emit StrategySet(agentId);
    }

    /// @notice Encrypted strategy handles. Decryptable only by the owner and the operator.
    function strategyOf(uint256 agentId) external view returns (euint8, euint8, euint8) {
        Strategy storage s = _strategy[agentId];
        return (s.personality, s.aggression, s.risk);
    }

    /// @inheritdoc IAgentRegistry
    function ownerOf(uint256 agentId) public view override(ERC721, IAgentRegistry) returns (address) {
        return ERC721.ownerOf(agentId);
    }

    /// @inheritdoc IAgentRegistry
    function isAuthorized(uint256 agentId, address account) external view returns (bool) {
        address owner = _ownerOf(agentId);
        if (owner == address(0)) return false;
        return account == owner || account == operatorOf[agentId];
    }

    /// @dev A transfer clears the operator and wipes the strategy. FHE permissions cannot be revoked,
    ///      so the old owner and operator keep access to the old handles; wiping makes those handles
    ///      unreachable and the new owner starts from a blank strategy.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0) && from != to && agentOf[from] == tokenId) delete agentOf[from];
        if (to != address(0) && agentOf[to] == 0) agentOf[to] = tokenId;
        if (from != address(0)) {
            delete _strategy[tokenId];
            if (operatorOf[tokenId] != address(0)) {
                operatorOf[tokenId] = address(0);
                emit OperatorSet(tokenId, address(0));
            }
        }
    }

    function _requireOwner(uint256 agentId) private view {
        if (_ownerOf(agentId) != msg.sender) revert NotAgentOwner(agentId, msg.sender);
    }

    function _allowStrategy(Strategy storage s, address account) private {
        if (FHE.isInitialized(s.personality)) {
            FHE.allowThis(s.personality);
            FHE.allow(s.personality, account);
            FHE.allowThis(s.aggression);
            FHE.allow(s.aggression, account);
            FHE.allowThis(s.risk);
            FHE.allow(s.risk, account);
        }
    }
}
