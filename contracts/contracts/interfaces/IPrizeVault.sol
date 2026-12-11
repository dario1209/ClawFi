// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice The slice of PrizeVault that ClawArena depends on. Every state-changing call is ClawArena only.
interface IPrizeVault {
    /// @notice The ClawArena this vault serves.
    function arena() external view returns (address);

    /// @notice Registers a Sponsored machine and the depositor who stocks it.
    function register(uint8 machineId, address depositor) external;

    /// @notice True when all five bears of the machine are stocked.
    function isReady(uint8 machineId) external view returns (bool);

    /// @notice Pays the winner the position behind the captured bear, then marks that bear for restocking.
    /// @param eligible Encrypted: whether the winner actually paid the entry fee. If not, nothing is paid and
    ///        the position stays behind the empty slot for the depositor's next restock.
    function payWinner(uint8 machineId, uint8 slot, address winner, ebool eligible) external;

    /// @notice Adds entry fees (already transferred to the vault) to the machine's fee balance.
    function creditFees(uint8 machineId, euint64 amount) external;
}
