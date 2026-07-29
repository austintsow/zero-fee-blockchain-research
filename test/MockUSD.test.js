const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("MockUSD", function () {
  const INITIAL_SUPPLY = ethers.parseUnits("1000000", 6);

  async function deployFixture() {
    const [deployer, alice] = await ethers.getSigners();
    const MockUSD = await ethers.getContractFactory("MockUSD");
    const token = await MockUSD.deploy(INITIAL_SUPPLY);
    return { token, deployer, alice };
  }

  it("mints the initial supply to the deployer with 6 decimals", async function () {
    const { token, deployer } = await deployFixture();
    expect(await token.decimals()).to.equal(6);
    expect(await token.balanceOf(deployer.address)).to.equal(INITIAL_SUPPLY);
  });

  it("transfers between accounts", async function () {
    const { token, deployer, alice } = await deployFixture();
    const amount = ethers.parseUnits("100", 6);

    await token.transfer(alice.address, amount);

    expect(await token.balanceOf(alice.address)).to.equal(amount);
  });
});
