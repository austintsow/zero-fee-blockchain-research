// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice custodial balance pool that models how instant, fee-free transfers actually
/// work in practice: users deposit once on-chain, then move balances between each other
/// off-chain (signed instructions, applied instantly, no fee), and an operator periodically
/// settles a batch of those instructions in a single on-chain transaction. the fee isn't
/// eliminated, it's amortized across the whole batch instead of paid per transfer.
contract SettlementPool is EIP712 {
    using ECDSA for bytes32;

    struct SettlementInstruction {
        address from;
        address to;
        uint256 amount;
        uint256 nonce;
        uint256 deadline;
    }

    bytes32 private constant SETTLEMENT_INSTRUCTION_TYPEHASH = keccak256(
        "SettlementInstruction(address from,address to,uint256 amount,uint256 nonce,uint256 deadline)"
    );

    IERC20 public immutable token;
    address public immutable operator;

    mapping(address => uint256) public balanceOf;
    mapping(address => uint256) public nonces;

    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);
    event Settled(address indexed from, address indexed to, uint256 amount);

    error NotOperator(address caller);
    error AuthorizationExpired(uint256 deadline, uint256 blockTimestamp);
    error InvalidNonce(uint256 provided, uint256 expected);
    error InvalidSignature();
    error InsufficientBalance(address account, uint256 balance, uint256 requested);
    error ArrayLengthMismatch();

    modifier onlyOperator() {
        if (msg.sender != operator) {
            revert NotOperator(msg.sender);
        }
        _;
    }

    constructor(IERC20 token_, address operator_) EIP712("SettlementPool", "1") {
        token = token_;
        operator = operator_;
    }

    function deposit(uint256 amount) external {
        token.transferFrom(msg.sender, address(this), amount);
        balanceOf[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        uint256 currentBalance = balanceOf[msg.sender];
        if (currentBalance < amount) {
            revert InsufficientBalance(msg.sender, currentBalance, amount);
        }
        balanceOf[msg.sender] = currentBalance - amount;
        token.transfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice applies a batch of previously signed, off-chain instant transfers in one
    /// on-chain transaction. only the designated operator can settle, since it's the
    /// operator's off-chain ledger that ordered and authorized these instructions.
    function settleBatch(SettlementInstruction[] calldata instructions, bytes[] calldata signatures)
        external
        onlyOperator
    {
        if (instructions.length != signatures.length) {
            revert ArrayLengthMismatch();
        }

        for (uint256 i = 0; i < instructions.length; i++) {
            _applyInstruction(instructions[i], signatures[i]);
        }
    }

    function _applyInstruction(SettlementInstruction calldata instruction, bytes calldata signature) private {
        if (block.timestamp > instruction.deadline) {
            revert AuthorizationExpired(instruction.deadline, block.timestamp);
        }

        uint256 expectedNonce = nonces[instruction.from];
        if (instruction.nonce != expectedNonce) {
            revert InvalidNonce(instruction.nonce, expectedNonce);
        }

        bytes32 structHash = keccak256(
            abi.encode(
                SETTLEMENT_INSTRUCTION_TYPEHASH,
                instruction.from,
                instruction.to,
                instruction.amount,
                instruction.nonce,
                instruction.deadline
            )
        );
        address signer = _hashTypedDataV4(structHash).recover(signature);
        if (signer != instruction.from) {
            revert InvalidSignature();
        }

        uint256 senderBalance = balanceOf[instruction.from];
        if (senderBalance < instruction.amount) {
            revert InsufficientBalance(instruction.from, senderBalance, instruction.amount);
        }

        nonces[instruction.from] = expectedNonce + 1;
        balanceOf[instruction.from] = senderBalance - instruction.amount;
        balanceOf[instruction.to] += instruction.amount;

        emit Settled(instruction.from, instruction.to, instruction.amount);
    }
}
