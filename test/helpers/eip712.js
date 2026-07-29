// shared eip-712 typed-data builders so both test suites sign in exactly the way
// the contracts expect, instead of duplicating domain/type definitions per file.

function transferAuthorizationDomain(chainId, verifyingContract) {
  return {
    name: "GaslessRelay",
    version: "1",
    chainId,
    verifyingContract,
  };
}

const TRANSFER_AUTHORIZATION_TYPES = {
  TransferAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

async function signTransferAuthorization(signer, chainId, verifyingContract, authorization) {
  const domain = transferAuthorizationDomain(chainId, verifyingContract);
  return signer.signTypedData(domain, TRANSFER_AUTHORIZATION_TYPES, authorization);
}

function settlementInstructionDomain(chainId, verifyingContract) {
  return {
    name: "SettlementPool",
    version: "1",
    chainId,
    verifyingContract,
  };
}

const SETTLEMENT_INSTRUCTION_TYPES = {
  SettlementInstruction: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

async function signSettlementInstruction(signer, chainId, verifyingContract, instruction) {
  const domain = settlementInstructionDomain(chainId, verifyingContract);
  return signer.signTypedData(domain, SETTLEMENT_INSTRUCTION_TYPES, instruction);
}

module.exports = {
  signTransferAuthorization,
  signSettlementInstruction,
};
