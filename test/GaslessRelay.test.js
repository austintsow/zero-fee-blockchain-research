const { expect } = require("chai");
const { ethers } = require("hardhat");
const { signTransferAuthorization } = require("./helpers/eip712");

describe("GaslessRelay", function () {
  const INITIAL_SUPPLY = ethers.parseUnits("1000000", 6);
  const ONE_HOUR = 60 * 60;

  async function deployFixture() {
    const [deployer, alice, bob, relayer] = await ethers.getSigners();

    const MockUSD = await ethers.getContractFactory("MockUSD");
    const token = await MockUSD.deploy(INITIAL_SUPPLY);

    const GaslessRelay = await ethers.getContractFactory("GaslessRelay");
    const relay = await GaslessRelay.deploy(await token.getAddress());

    const startingBalance = ethers.parseUnits("1000", 6);
    await token.transfer(alice.address, startingBalance);
    await token.connect(alice).approve(await relay.getAddress(), ethers.MaxUint256);

    const chainId = (await ethers.provider.getNetwork()).chainId;

    return { token, relay, deployer, alice, bob, relayer, chainId, startingBalance };
  }

  async function buildAuthorization(relay, chainId, signer, overrides = {}) {
    const nonce = overrides.nonce ?? (await relay.nonces(signer.address));
    const deadline = overrides.deadline ?? (Math.floor(Date.now() / 1000) + ONE_HOUR);
    const authorization = {
      from: signer.address,
      to: overrides.to,
      amount: overrides.amount,
      nonce,
      deadline,
    };
    const signature = await signTransferAuthorization(
      signer,
      chainId,
      await relay.getAddress(),
      authorization
    );
    return { authorization, signature };
  }

  it("lets a relayer move tokens on behalf of a signer who pays zero gas for the transfer", async function () {
    const { token, relay, alice, bob, relayer, chainId } = await deployFixture();
    const amount = ethers.parseUnits("50", 6);

    const { authorization, signature } = await buildAuthorization(relay, chainId, alice, {
      to: bob.address,
      amount,
    });

    const aliceEthBefore = await ethers.provider.getBalance(alice.address);

    const tx = await relay.connect(relayer).relayTransfer(authorization, signature);
    const receipt = await tx.wait();

    const aliceEthAfter = await ethers.provider.getBalance(alice.address);

    expect(await token.balanceOf(bob.address)).to.equal(amount);
    // alice never submitted a transaction for the transfer, so her eth balance
    // (gas budget) is untouched. the relayer is the one who paid for this receipt.
    expect(aliceEthAfter).to.equal(aliceEthBefore);
    expect(receipt.from.toLowerCase()).to.equal(relayer.address.toLowerCase());

    console.log(`      gas paid by relayer for one relayed transfer: ${receipt.gasUsed.toString()}`);
  });

  it("advances the sender's nonce so a signature can't be replayed", async function () {
    const { relay, alice, bob, relayer, chainId } = await deployFixture();
    const amount = ethers.parseUnits("10", 6);

    const { authorization, signature } = await buildAuthorization(relay, chainId, alice, {
      to: bob.address,
      amount,
    });

    await relay.connect(relayer).relayTransfer(authorization, signature);

    await expect(relay.connect(relayer).relayTransfer(authorization, signature))
      .to.be.revertedWithCustomError(relay, "InvalidNonce")
      .withArgs(0, 1);
  });

  it("rejects an authorization signed by someone other than `from`", async function () {
    const { relay, alice, bob, relayer, chainId } = await deployFixture();
    const amount = ethers.parseUnits("10", 6);

    const { authorization, signature } = await buildAuthorization(relay, chainId, bob, {
      to: bob.address,
      amount,
    });
    // claim the authorization is alice's, but it was signed by bob
    authorization.from = alice.address;

    await expect(
      relay.connect(relayer).relayTransfer(authorization, signature)
    ).to.be.revertedWithCustomError(relay, "InvalidSignature");
  });

  it("rejects an authorization past its deadline", async function () {
    const { relay, alice, bob, relayer, chainId } = await deployFixture();
    const amount = ethers.parseUnits("10", 6);
    const expiredDeadline = Math.floor(Date.now() / 1000) - ONE_HOUR;

    const { authorization, signature } = await buildAuthorization(relay, chainId, alice, {
      to: bob.address,
      amount,
      deadline: expiredDeadline,
    });

    await expect(
      relay.connect(relayer).relayTransfer(authorization, signature)
    ).to.be.revertedWithCustomError(relay, "AuthorizationExpired");
  });
});
