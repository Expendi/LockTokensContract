import "hardhat-deploy"
import "@nomiclabs/hardhat-ethers"
import { task, types } from "hardhat/config"

task("deployYield", "Deploys a fresh TokenLockYield contract with Morpho integration")
  .addParam("owner", "Address of the owner", undefined, types.string)
  .addParam("token", "Address of the token to lock (e.g., USDC)", undefined, types.string)
  .addParam(
    "depositDeadline",
    "Unix timestamp (seconds) of the deposit deadline",
    undefined,
    types.int
  )
  .addParam(
    "lockDuration",
    "Lock duration in seconds, period starts after the deposit deadline",
    undefined,
    types.int
  )
  .addParam(
    "name",
    "Name of the token representing the claim on the locked token",
    undefined,
    types.string
  )
  .addParam(
    "symbol",
    "Symbol of the token representing the claim on the locked token",
    undefined,
    types.string
  )
  .addOptionalParam(
    "morphoVault",
    "Address of the Morpho vault (optional, can be set later)",
    undefined,
    types.string
  )
  .addOptionalParam(
    "enableYield",
    "Enable yield generation immediately (requires morphoVault)",
    false,
    types.boolean
  )
  .addOptionalParam(
    "minDeposit",
    "Minimum deposit amount (in token units with decimals)",
    "0",
    types.string
  )
  .setAction(async (taskArgs, hre) => {
    const [caller] = await hre.ethers.getSigners()
    console.log("Using the account:", caller.address)
    console.log("Network:", hre.network.name)

    const TokenLockYield = await hre.ethers.getContractFactory("TokenLockYield")
    const tokenLock = await hre.upgrades.deployProxy(TokenLockYield, [
      taskArgs.owner,
      taskArgs.token,
      taskArgs.depositDeadline,
      taskArgs.lockDuration,
      taskArgs.name,
      taskArgs.symbol,
    ])

    console.log("TokenLockYield proxy deployed to:", tokenLock.address)
    console.log("Waiting for deploy transaction to be mined...")

    await tokenLock.deployed()
    const implementationAddress =
      await hre.upgrades.erc1967.getImplementationAddress(tokenLock.address)
    console.log(
      "Using the logic implementation contract deployed at:",
      implementationAddress
    )

    if (taskArgs.minDeposit && taskArgs.minDeposit !== "0") {
      console.log("Setting minimum deposit amount:", taskArgs.minDeposit)
      const tx = await tokenLock.setMinDepositAmount(taskArgs.minDeposit)
      await tx.wait()
      console.log("Minimum deposit set successfully")
    }

    if (taskArgs.morphoVault) {
      console.log("Setting Morpho vault:", taskArgs.morphoVault)
      const tx = await tokenLock.setMorphoVault(taskArgs.morphoVault)
      await tx.wait()
      console.log("Morpho vault set successfully")

      if (taskArgs.enableYield) {
        console.log("Enabling yield generation...")
        const tx2 = await tokenLock.enableYield(true)
        await tx2.wait()
        console.log("Yield generation enabled")
      }
    }

    console.log("\n=== Deployment Summary ===")
    console.log("Proxy Address:", tokenLock.address)
    console.log("Implementation:", implementationAddress)
    console.log("Owner:", taskArgs.owner)
    console.log("Token:", taskArgs.token)
    console.log("Deposit Deadline:", new Date(taskArgs.depositDeadline * 1000).toISOString())
    console.log("Lock Duration:", taskArgs.lockDuration, "seconds")
    console.log("Morpho Vault:", taskArgs.morphoVault || "Not set")
    console.log("Yield Enabled:", taskArgs.enableYield && taskArgs.morphoVault ? "Yes" : "No")
  })

export {}
