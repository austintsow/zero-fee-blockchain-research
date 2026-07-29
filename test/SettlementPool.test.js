const { expect } = require("chai");
const { ethers } = require("hardhat");
const { signSettlementInstruction } = require("./helpers/eip712");

describe("SettlementPool", function () {
  const INITIAL_SUPPLY = ethers.parseUnits("1000000", 6);
  const DEPOSIT_AMOUNT = ethers.parseUnits("1000", 6);
  const TRANSFER_AMOUNT = ethers.parseUnits("10", 6);
  const ONE_HOUR = 60 * 60;
  const BATCH_SIZE = 10;

  async function deployFixture() {
    const signers = await ethers.getSigners();
    const [deployer, operator, ...rest] = signers;
    const users = rest.slice(0, BATCH_SIZE);

    const MockUSD = await ethers.getContractFactory("MockUSD");
    const token = await MockUSD.deploy(INITIAL_SUPPLY);

    const SettlementPool = await ethers.getContractFactory("SettlementPool");
    const pool = await SettlementPool.deploy(await token.getAddress(), operator.address);

    for (const user of users) {
      await token.transfer(user.address, DEPOSIT_AMOUNT * 2n);
    }

    const chainId = (await ethers.provider.getNetwork()).chainId;

    return { token, pool, deployer, operator, users, chainId };
  }

  async function depositAll(token, pool, users, amount) {
    for (const user of users) {
      await token.connect(user).approve(await pool.getAddress(), ethers.MaxUint256);
      await pool.connect(user).deposit(amount);
    }
  }

  it("moves internal balances instantly with no on-chain transaction from the users involved", async function () {
    const { token, pool, operator, users, chainId } = await deployFixture();
    await depositAll(token, pool, users, DEPOSIT_AMOUNT);

    const [sender, recipient] = users;
    const instruction = {
      from: sender.address,
      to: recipient.address,
      amount: TRANSFER_AMOUNT,
      nonce: await pool.nonces(sender.address),
      deadline: Math.floor(Date.now() / 1000) + ONE_HOUR,
    };
    const signature = await signSettlementInstruction(sender, chainId, await pool.getAddress(), instruction);

    const senderEthBefore = await ethers.provider.getBalance(sender.address);
    const senderPoolBalanceBefore = await pool.balanceOf(sender.address);
    const recipientPoolBalanceBefore = await pool.balanceOf(recipient.address);

    // operator settles on-chain; the sender only ever signed an off-chain message.
    await pool.connect(operator).settleBatch([instruction], [signature]);

    const senderEthAfter = await ethers.provider.getBalance(sender.address);

    expect(senderEthAfter).to.equal(senderEthBefore);
    expect(await pool.balanceOf(sender.address)).to.equal(senderPoolBalanceBefore - TRANSFER_AMOUNT);
    expect(await pool.balanceOf(recipient.address)).to.equal(recipientPoolBalanceBefore + TRANSFER_AMOUNT);
  });

  it("rejects a settlement submitted by anyone other than the operator", async function () {
    const { token, pool, users } = await deployFixture();
    await depositAll(token, pool, users, DEPOSIT_AMOUNT);
    const [sender, recipient, notOperator] = users;

    const instruction = {
      from: sender.address,
      to: recipient.address,
      amount: TRANSFER_AMOUNT,
      nonce: 0,
      deadline: Math.floor(Date.now() / 1000) + ONE_HOUR,
    };

    await expect(
      pool.connect(notOperator).settleBatch([instruction], ["0x"])
    ).to.be.revertedWithCustomError(pool, "NotOperator");
  });

  it("rejects settling more than a sender's pool balance", async function () {
    const { token, pool, operator, users, chainId } = await deployFixture();
    await depositAll(token, pool, users, DEPOSIT_AMOUNT);
    const [sender, recipient] = users;

    const instruction = {
      from: sender.address,
      to: recipient.address,
      amount: DEPOSIT_AMOUNT * 10n,
      nonce: await pool.nonces(sender.address),
      deadline: Math.floor(Date.now() / 1000) + ONE_HOUR,
    };
    const signature = await signSettlementInstruction(sender, chainId, await pool.getAddress(), instruction);

    await expect(
      pool.connect(operator).settleBatch([instruction], [signature])
    ).to.be.revertedWithCustomError(pool, "InsufficientBalance");
  });

  it("lets a user withdraw their real tokens back out of the pool", async function () {
    const { token, pool, users } = await deployFixture();
    await depositAll(token, pool, users, DEPOSIT_AMOUNT);
    const [user] = users;

    const balanceBefore = await token.balanceOf(user.address);
    await pool.connect(user).withdraw(DEPOSIT_AMOUNT);
    const balanceAfter = await token.balanceOf(user.address);

    expect(balanceAfter - balanceBefore).to.equal(DEPOSIT_AMOUNT);
    expect(await pool.balanceOf(user.address)).to.equal(0);
  });

  describe("naive on-chain transfers vs one signature-verified settlement", function () {
    it(`compares ${BATCH_SIZE} direct token transfers against ${BATCH_SIZE} instructions settled in a single transaction`, async function () {
      const { token, pool, operator, users, chainId } = await deployFixture();
      await depositAll(token, pool, users, DEPOSIT_AMOUNT);

      // baseline: every user sends their own on-chain erc20 transfer, one tx each,
      // paying gas individually. this is the "no pool" world.
      let naiveGasTotal = 0n;
      let naiveTxCount = 0;
      for (let i = 0; i < users.length - 1; i++) {
        const tx = await token.connect(users[i]).transfer(users[i + 1].address, TRANSFER_AMOUNT);
        const receipt = await tx.wait();
        naiveGasTotal += receipt.gasUsed;
        naiveTxCount += 1;
      }

      // settled: the same set of transfers, signed off-chain by each sender (no
      // transaction, no gas) and applied in a single transaction paid by the operator.
      const instructions = [];
      const signatures = [];
      for (let i = 0; i < users.length - 1; i++) {
        const sender = users[i];
        const instruction = {
          from: sender.address,
          to: users[i + 1].address,
          amount: TRANSFER_AMOUNT,
          nonce: await pool.nonces(sender.address),
          deadline: Math.floor(Date.now() / 1000) + ONE_HOUR,
        };
        instructions.push(instruction);
        signatures.push(await signSettlementInstruction(sender, chainId, await pool.getAddress(), instruction));
      }

      const batchTx = await pool.connect(operator).settleBatch(instructions, signatures);
      const batchReceipt = await batchTx.wait();
      const settledGasTotal = batchReceipt.gasUsed;
      const settledTxCount = 1;

      const transferCount = BigInt(users.length - 1);
      const naiveAveragePerTransfer = naiveGasTotal / transferCount;
      const settledAveragePerTransfer = settledGasTotal / transferCount;
      const deltaVsNaivePct = ((settledGasTotal - naiveGasTotal) * 10000n) / naiveGasTotal;

      console.log(`
      --- ${transferCount} transfers: naive vs signature-verified settlement ---
      naive:   ${naiveTxCount} on-chain transactions, ${naiveGasTotal.toString()} total gas, paid by each sender individually
      settled: ${settledTxCount} on-chain transaction,  ${settledGasTotal.toString()} total gas, paid entirely by the operator
      per-transfer average gas: naive ${naiveAveragePerTransfer.toString()} vs settled ${settledAveragePerTransfer.toString()}
      settled total gas vs naive total gas: ${(Number(deltaVsNaivePct) / 100).toFixed(2)}%
      `);

      // the real win isn't lower total gas, on-chain ecdsa recovery per instruction
      // is not free, it's that a single party absorbs one transaction instead of
      // every sender needing their own eth balance and submitting their own tx.
      expect(naiveTxCount).to.equal(Number(transferCount));
      expect(settledTxCount).to.equal(1);
    });
  });
});
