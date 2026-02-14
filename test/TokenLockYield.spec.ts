import { expect } from "chai"
import { deployments, ethers, upgrades, network } from "hardhat"
import "@nomiclabs/hardhat-ethers"
import { BigNumber } from "@ethersproject/bignumber"

import { TokenLockYield as TokenLockYieldT } from "../typechain-types"
import { MockERC4626 as MockERC4626T } from "../typechain-types"
import { TestToken as TestTokenT } from "../typechain-types"

import { SignerWithAddress } from "@nomiclabs/hardhat-ethers/signers"

describe("TokenLockYield", () => {
  let owner: SignerWithAddress
  let user: SignerWithAddress
  let user2: SignerWithAddress

  const ONE = BigNumber.from(10).pow(18)

  const now = Math.round(Date.now() / 1000)
  const oneWeek = 7 * 24 * 60 * 60

  const deployProxyOpts = {
    unsafeAllow: ["delegatecall" as const],
  }

  const setupTest = deployments.createFixture(async () => {
    ;[owner, user, user2] = await ethers.getSigners()

    await deployments.fixture()
    const Token = await ethers.getContractFactory("TestToken")
    const token = (await Token.deploy(18)) as TestTokenT
    const TokenLockYield = await ethers.getContractFactory("TokenLockYield")
    const MockVault = await ethers.getContractFactory("MockERC4626")

    const vault = (await MockVault.deploy(
      token.address,
      "Mock Vault",
      "mVault"
    )) as MockERC4626T

    await token.mint(user.address, ONE.mul(100))
    await token.mint(user2.address, ONE.mul(100))
    await token.mint(owner.address, ONE.mul(100))

    return { Token, token, TokenLockYield, vault, MockVault }
  })

  describe("initialize", () => {
    it("sets the owner and stores the provided arguments", async () => {
      const { TokenLockYield, token } = await setupTest()

      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      expect(await tokenLock.owner()).to.equal(owner.address)
      expect(await tokenLock.token()).to.equal(token.address)
      expect(await tokenLock.depositDeadline()).to.equal(now + oneWeek)
      expect(await tokenLock.lockDuration()).to.equal(2 * oneWeek)
      expect(await tokenLock.name()).to.equal("Locked TestToken")
      expect(await tokenLock.symbol()).to.equal("LTT")
      expect(await tokenLock.yieldEnabled()).to.equal(false)
      expect(await tokenLock.totalShares()).to.equal(0)
    })
  })

  describe("deposit()", () => {
    it("reverts with ZeroAmount() if amount is zero", async () => {
      const { token, TokenLockYield } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await expect(tokenLock.connect(user).deposit(0)).to.be.revertedWith(
        "ZeroAmount()"
      )
    })

    it("reverts with BelowMinDeposit() if below minimum", async () => {
      const { token, TokenLockYield } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMinDepositAmount(ONE.mul(10))
      await token.connect(user).approve(tokenLock.address, ONE)

      await expect(tokenLock.connect(user).deposit(ONE)).to.be.revertedWith(
        "BelowMinDeposit()"
      )
    })

    it("transfers tokens without vault when yield disabled", async () => {
      const { token, TokenLockYield } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await token.connect(user).approve(tokenLock.address, ONE)

      await expect(() =>
        tokenLock.connect(user).deposit(ONE)
      ).to.changeTokenBalances(token, [user, tokenLock], [ONE.mul(-1), ONE])

      expect(await tokenLock.balanceOf(user.address)).to.equal(ONE)
      expect(await tokenLock.totalSupply()).to.equal(ONE)
      expect(await tokenLock.totalShares()).to.equal(0)
    })

    it("deposits to vault when yield enabled", async () => {
      const { token, TokenLockYield, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)

      await tokenLock.connect(user).deposit(ONE)

      expect(await tokenLock.balanceOf(user.address)).to.equal(ONE)
      expect(await tokenLock.totalSupply()).to.equal(ONE)
      expect(await tokenLock.totalShares()).to.equal(ONE)
      expect(await vault.balanceOf(tokenLock.address)).to.equal(ONE)
      expect(await token.balanceOf(vault.address)).to.equal(ONE)
    })

    it("reverts if the deposit deadline has passed", async () => {
      const { token, TokenLockYield } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now - oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await token.connect(user).approve(tokenLock.address, ONE)

      await expect(tokenLock.connect(user).deposit(ONE)).to.be.revertedWith(
        "DepositPeriodOver()"
      )
    })
  })

  describe("withdraw()", () => {
    const setupWithLocked = async (
      weeksSinceLockEnd: number,
      enableYield = false
    ) => {
      const { token, TokenLockYield, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      if (enableYield) {
        await tokenLock.setMorphoVault(vault.address)
        await tokenLock.enableYield(true)
      }

      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      await network.provider.send("evm_setNextBlockTimestamp", [
        now + 3 * oneWeek + weeksSinceLockEnd * oneWeek,
      ])

      return { tokenLock, token, vault }
    }

    it("reverts if the lock period is not over yet", async () => {
      const { tokenLock } = await setupWithLocked(-1)
      await expect(tokenLock.connect(user).withdraw(ONE)).to.be.revertedWith(
        "LockPeriodOngoing()"
      )
    })

    it("reverts if the claimed amount exceeds the balance", async () => {
      const { tokenLock } = await setupWithLocked(1)
      await expect(
        tokenLock.connect(user).withdraw(ONE.mul(2))
      ).to.be.revertedWith("ExceedsBalance()")
    })

    it("reverts with ZeroAmount() if amount is zero", async () => {
      const { tokenLock } = await setupWithLocked(1)
      await expect(tokenLock.connect(user).withdraw(0)).to.be.revertedWith(
        "ZeroAmount()"
      )
    })

    it("transfers tokens directly when yield disabled", async () => {
      const { tokenLock, token } = await setupWithLocked(1, false)

      await expect(() =>
        tokenLock.connect(user).withdraw(ONE)
      ).to.changeTokenBalance(token, user, ONE)

      expect(await tokenLock.balanceOf(user.address)).to.equal(0)
      expect(await tokenLock.totalSupply()).to.equal(0)
    })

    it("redeems from vault with yield when yield enabled", async () => {
      const { tokenLock, token, vault } = await setupWithLocked(1, true)

      const yieldAmount = ONE.div(10)
      await token.connect(owner).approve(vault.address, yieldAmount)
      await vault.connect(owner).simulateYield(yieldAmount)

      const balanceBefore = await token.balanceOf(user.address)
      await tokenLock.connect(user).withdraw(ONE)
      const balanceAfter = await token.balanceOf(user.address)

      const received = balanceAfter.sub(balanceBefore)
      expect(received).to.equal(ONE.add(yieldAmount))
      expect(await tokenLock.balanceOf(user.address)).to.equal(0)
      expect(await tokenLock.totalShares()).to.equal(0)
    })

    it("allows withdrawals during the deposit period", async () => {
      const { tokenLock } = await setupWithLocked(-2.5)
      await expect(tokenLock.connect(user).withdraw(ONE))
        .to.emit(tokenLock, "Transfer")
        .withArgs(tokenLock.address, user.address, ONE)
    })
  })

  describe("withdrawWithSlippage()", () => {
    it("reverts with SlippageExceeded() if below min", async () => {
      const { token, TokenLockYield, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      await network.provider.send("evm_setNextBlockTimestamp", [
        now + 4 * oneWeek,
      ])

      await expect(
        tokenLock.connect(user).withdrawWithSlippage(ONE, ONE.mul(2))
      ).to.be.revertedWith("SlippageExceeded()")
    })

    it("succeeds when received meets minimum", async () => {
      const { token, TokenLockYield, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      await network.provider.send("evm_setNextBlockTimestamp", [
        now + 4 * oneWeek,
      ])

      await expect(tokenLock.connect(user).withdrawWithSlippage(ONE, ONE))
        .to.emit(tokenLock, "Transfer")
        .withArgs(tokenLock.address, user.address, ONE)
    })
  })

  describe("admin functions", () => {
    it("setMorphoVault() can only be called by owner", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await expect(
        tokenLock.connect(user).setMorphoVault(vault.address)
      ).to.be.revertedWith("Ownable: caller is not the owner")

      await expect(tokenLock.setMorphoVault(vault.address))
        .to.emit(tokenLock, "MorphoVaultSet")
        .withArgs(vault.address)
    })

    it("setMorphoVault() reverts with YieldStillEnabled() if yield is enabled", async () => {
      const { TokenLockYield, token, vault, MockVault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)

      const newVault = await MockVault.deploy(token.address, "New Vault", "nVault")

      await expect(
        tokenLock.setMorphoVault(newVault.address)
      ).to.be.revertedWith("YieldStillEnabled()")
    })

    it("setMorphoVault() reverts with AssetMismatch() if vault asset != token", async () => {
      const { TokenLockYield, token, Token, MockVault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      const wrongToken = await Token.deploy(18)
      const wrongVault = await MockVault.deploy(wrongToken.address, "Wrong Vault", "wVault")

      await expect(
        tokenLock.setMorphoVault(wrongVault.address)
      ).to.be.revertedWith("AssetMismatch()")
    })

    it("enableYield() reverts with VaultNotSet() if no vault", async () => {
      const { TokenLockYield, token } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await expect(tokenLock.enableYield(true)).to.be.revertedWith(
        "VaultNotSet()"
      )
    })

    it("enableYield() emits event when vault set", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await expect(tokenLock.enableYield(true))
        .to.emit(tokenLock, "YieldEnabled")
        .withArgs(true)
    })

    it("emergencyWithdrawFromVault() redeems all shares", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      expect(await tokenLock.totalShares()).to.equal(ONE)

      await expect(tokenLock.emergencyWithdrawFromVault())
        .to.emit(tokenLock, "EmergencyWithdraw")
        .withArgs(ONE, ONE)

      expect(await tokenLock.totalShares()).to.equal(0)
      expect(await tokenLock.yieldEnabled()).to.equal(false)
      expect(await token.balanceOf(tokenLock.address)).to.equal(ONE)
    })

    it("pause() and unpause() work correctly", async () => {
      const { TokenLockYield, token } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await token.connect(user).approve(tokenLock.address, ONE)

      await tokenLock.pause()
      await expect(tokenLock.connect(user).deposit(ONE)).to.be.revertedWith(
        "Pausable: paused"
      )

      await tokenLock.unpause()
      await tokenLock.connect(user).deposit(ONE)
      expect(await tokenLock.balanceOf(user.address)).to.equal(ONE)
    })
  })

  describe("view functions", () => {
    it("totalAssetsInVault() returns correct value", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      expect(await tokenLock.totalAssetsInVault()).to.equal(ONE)

      const yieldAmount = ONE.div(10)
      await token.connect(owner).approve(vault.address, yieldAmount)
      await vault.connect(owner).simulateYield(yieldAmount)

      expect(await tokenLock.totalAssetsInVault()).to.equal(
        ONE.add(yieldAmount)
      )
    })

    it("pendingYield() returns correct value", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)
      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)

      expect(await tokenLock.pendingYield()).to.equal(0)

      const yieldAmount = ONE.div(10)
      await token.connect(owner).approve(vault.address, yieldAmount)
      await vault.connect(owner).simulateYield(yieldAmount)

      expect(await tokenLock.pendingYield()).to.equal(yieldAmount)
    })

    it("userPendingYield() returns proportional yield", async () => {
      const { TokenLockYield, token, vault } = await setupTest()
      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await tokenLock.setMorphoVault(vault.address)
      await tokenLock.enableYield(true)

      await token.connect(user).approve(tokenLock.address, ONE)
      await tokenLock.connect(user).deposit(ONE)
      await token.connect(user2).approve(tokenLock.address, ONE.mul(3))
      await tokenLock.connect(user2).deposit(ONE.mul(3))

      const yieldAmount = ONE
      await token.connect(owner).approve(vault.address, yieldAmount)
      await vault.connect(owner).simulateYield(yieldAmount)

      expect(await tokenLock.userPendingYield(user.address)).to.equal(
        ONE.div(4)
      )
      expect(await tokenLock.userPendingYield(user2.address)).to.equal(
        ONE.mul(3).div(4)
      )
    })
  })

  describe("ERC-20 unsupported functions", () => {
    it("should revert with NotSupported()", async () => {
      const { TokenLockYield, token } = await setupTest()

      const tokenLock = (await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      await expect(
        tokenLock.allowance(user.address, user.address)
      ).to.be.revertedWith("NotSupported()")
      await expect(tokenLock.approve(user.address, 1000)).to.be.revertedWith(
        "NotSupported()"
      )
      await expect(tokenLock.transfer(user.address, 100)).to.be.revertedWith(
        "NotSupported()"
      )
      await expect(
        tokenLock.transferFrom(user.address, user.address, 100)
      ).to.be.revertedWith("NotSupported()")
    })
  })

  describe("upgradeability", () => {
    it("is upgradable", async () => {
      const { TokenLockYield, token } = await setupTest()

      const instance = await upgrades.deployProxy(
        TokenLockYield,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )

      const TokenLockYieldV2 = await ethers.getContractFactory("TokenLockYield")
      const upgraded = (await upgrades.upgradeProxy(
        instance.address,
        TokenLockYieldV2,
        deployProxyOpts
      )) as TokenLockYieldT

      expect(await upgraded.name()).to.equal("Locked TestToken")
    })

    it("cannot be upgraded by non-owner", async () => {
      const { token, TokenLockYield } = await setupTest()
      const TokenLockOwner = await ethers.getContractFactory("TokenLockYield", {
        signer: owner,
      })

      const instance = (await upgrades.deployProxy(
        TokenLockOwner,
        [
          owner.address,
          token.address,
          now + oneWeek,
          2 * oneWeek,
          "Locked TestToken",
          "LTT",
        ],
        deployProxyOpts
      )) as TokenLockYieldT

      const TokenLockYieldV2 = await ethers.getContractFactory(
        "TokenLockYield",
        { signer: user }
      )

      await expect(
        upgrades.upgradeProxy(instance.address, TokenLockYieldV2, deployProxyOpts)
      ).to.be.revertedWith("Ownable: caller is not the owner")
    })
  })
})
