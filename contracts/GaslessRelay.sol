// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice lets a token holder authorize a transfer off-chain and have a relayer submit it
/// and pay the gas. the sender never sends a transaction for the transfer itself, so the
/// fee doesn't disappear, it shifts to whoever operates the relayer.
contract GaslessRelay is EIP712 {
    using ECDSA for bytes32;

    struct TransferAuthorization {
        address from;
        address to;
        uint256 amount;
        uint256 nonce;
        uint256 deadline;
    }

    bytes32 private constant TRANSFER_AUTHORIZATION_TYPEHASH = keccak256(
        "TransferAuthorization(address from,address to,uint256 amount,uint256 nonce,uint256 deadline)"
    );

    IERC20 public immutable token;

    mapping(address => uint256) public nonces;

    event RelayedTransfer(address indexed from, address indexed to, uint256 amount, address relayer);

    error AuthorizationExpired(uint256 deadline, uint256 blockTimestamp);
    error InvalidNonce(uint256 provided, uint256 expected);
    error InvalidSignature();

    constructor(IERC20 token_) EIP712("GaslessRelay", "1") {
        token = token_;
    }

    /// @notice relayer-submitted transfer on behalf of `auth.from`, who must have already
    /// approved this contract to move `auth.amount` of `token`.
    function relayTransfer(TransferAuthorization calldata auth, bytes calldata signature) external {
        if (block.timestamp > auth.deadline) {
            revert AuthorizationExpired(auth.deadline, block.timestamp);
        }

        uint256 expectedNonce = nonces[auth.from];
        if (auth.nonce != expectedNonce) {
            revert InvalidNonce(auth.nonce, expectedNonce);
        }

        bytes32 structHash = keccak256(
            abi.encode(
                TRANSFER_AUTHORIZATION_TYPEHASH,
                auth.from,
                auth.to,
                auth.amount,
                auth.nonce,
                auth.deadline
            )
        );
        address signer = _hashTypedDataV4(structHash).recover(signature);
        if (signer != auth.from) {
            revert InvalidSignature();
        }

        nonces[auth.from] = expectedNonce + 1;

        token.transferFrom(auth.from, auth.to, auth.amount);

        emit RelayedTransfer(auth.from, auth.to, auth.amount, msg.sender);
    }
}
