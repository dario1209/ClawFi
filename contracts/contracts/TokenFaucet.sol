// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice A test token anyone may mint, as used under the Zama Protocol's mock confidential tokens.
interface IMintable {
    function mint(address to, uint256 amount) external;
    function decimals() external view returns (uint8);
}

/// @notice The part of a confidential ERC-20 wrapper the faucet uses. No return value is declared, so it works with
///         wrappers that return the minted handle and with ones that return nothing.
interface IConfidentialWrapper {
    function underlying() external view returns (address);
    function wrap(address to, uint256 amount) external;
}

interface IClawFaucet {
    function lastClaim(address account) external view returns (uint256);
    function CLAIM_COOLDOWN() external view returns (uint256);
    function claimFor(address account) external;
}

/// @title TokenFaucet
/// @notice Test network only. One call hands an account confidential test tokens: it mints each mock token, wraps it
///         into the recipient's private balance, and collects their daily CLAW if it is due. The recipient needs no
///         approval and sends nothing.
///
/// @dev The list of tokens is fixed when the faucet is deployed. There is no owner. It holds nothing between calls,
///      and there is nothing to protect: each underlying token can already be minted by anyone.
contract TokenFaucet {
    using SafeERC20 for IERC20;

    IClawFaucet public immutable claw;
    address[] private _wrappers;
    /// @notice How much of each token one call gives, in the underlying token's base units.
    mapping(address wrapper => uint256 amount) public amountOf;

    event Dripped(address indexed to);

    error LengthMismatch();

    /// @param wholeAmounts Whole tokens per call, in the order of `wrappers`.
    constructor(IClawFaucet claw_, address[] memory wrappers, uint256[] memory wholeAmounts) {
        if (wrappers.length != wholeAmounts.length) revert LengthMismatch();
        claw = claw_;
        for (uint256 i = 0; i < wrappers.length; i++) {
            address token = IConfidentialWrapper(wrappers[i]).underlying();
            amountOf[wrappers[i]] = wholeAmounts[i] * 10 ** IMintable(token).decimals();
            _wrappers.push(wrappers[i]);
            // Some tokens, USDT among them, do not return a value from approve.
            IERC20(token).forceApprove(wrappers[i], type(uint256).max);
        }
    }

    /// @notice Gives `to` every token in the list, privately, plus CLAW when their daily claim is due.
    function drip(address to) external {
        uint256 count = _wrappers.length;
        for (uint256 i = 0; i < count; i++) {
            address wrapper = _wrappers[i];
            uint256 amount = amountOf[wrapper];
            IMintable(IConfidentialWrapper(wrapper).underlying()).mint(address(this), amount);
            IConfidentialWrapper(wrapper).wrap(to, amount);
        }
        uint256 last = claw.lastClaim(to);
        if (last == 0 || block.timestamp >= last + claw.CLAIM_COOLDOWN()) claw.claimFor(to);
        emit Dripped(to);
    }

    /// @notice The confidential tokens this faucet hands out.
    function wrappers() external view returns (address[] memory) {
        return _wrappers;
    }
}
