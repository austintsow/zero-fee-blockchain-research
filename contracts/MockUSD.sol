// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

// stand-in stablecoin used to exercise the relay and settlement flows in tests.
// 6 decimals to mirror usdc/usdt.
contract MockUSD is ERC20 {
    uint8 private constant DECIMALS = 6;

    constructor(uint256 initialSupply) ERC20("Mock USD", "mUSD") {
        _mint(msg.sender, initialSupply);
    }

    function decimals() public pure override returns (uint8) {
        return DECIMALS;
    }
}
