# TokenLockYield Contract Guide + Base Mini-App Integration

## Part 1: Understanding TokenLockYield Contract

### Overview

TokenLockYield is an upgradeable smart contract that:
1. **Locks ERC20 tokens** (USDC/USDT) for a specified duration
2. **Generates yield** by depositing locked tokens into Morpho vaults (ERC4626)
3. **Distributes yield pro-rata** to users when they withdraw

### Contract Flow Diagram

```
User Deposits USDC
       │
       ▼
┌─────────────────┐    ┌─────────────────┐
│  TokenLockYield │───▶│   Morpho Vault  │
│                 │    │   (ERC4626)     │
│  balanceOf[user]│    │                 │
│  totalSupply    │    │  Earns Yield    │
│  totalShares    │◀───│                 │
└─────────────────┘    └─────────────────┘
       │
       ▼ (after lock period)
User Withdraws USDC + Yield
```

### Key State Variables

| Variable | Type | Description |
|----------|------|-------------|
| `token` | ERC20 | The locked token (e.g., USDC) |
| `depositDeadline` | uint256 | Unix timestamp - deposits allowed until this time |
| `lockDuration` | uint256 | Seconds tokens are locked after depositDeadline |
| `balanceOf[user]` | mapping | User's locked token balance |
| `totalSupply` | uint256 | Total tokens locked by all users |
| `morphoVault` | IERC4626 | Morpho vault for yield generation |
| `totalShares` | uint256 | Total vault shares held by contract |
| `yieldEnabled` | bool | Whether yield generation is active |

### User Functions

#### 1. `deposit(uint256 amount)`
```solidity
// Locks tokens in the contract
// MUST be called before depositDeadline
// If yield enabled: deposits to Morpho vault for yield
```

**Requirements:**
- `block.timestamp <= depositDeadline`
- `amount > 0`
- `amount >= minDepositAmount` (if set)
- User must have approved contract to spend tokens

#### 2. `withdraw(uint256 amount)`
```solidity
// Withdraws locked tokens + proportional yield
// Can ONLY be called:
//   - Before depositDeadline (early withdrawal)
//   - After depositDeadline + lockDuration (lock ended)
```

**Yield Calculation:**
```
sharesToBurn = (amount × totalShares) / totalSupply
assetsReceived = vault.redeem(sharesToBurn)
yield = assetsReceived - amount
userReceives = amount + yield
```

#### 3. `withdrawWithSlippage(uint256 amount, uint256 minReceived)`
```solidity
// Same as withdraw() but with slippage protection
// Reverts if received < minReceived
```

### View Functions

| Function | Returns | Description |
|----------|---------|-------------|
| `balanceOf(address)` | uint256 | User's locked balance |
| `totalSupply()` | uint256 | Total locked tokens |
| `totalAssetsInVault()` | uint256 | Current value of vault position |
| `pendingYield()` | uint256 | Total accrued yield |
| `userPendingYield(address)` | uint256 | User's share of yield |
| `decimals()` | uint8 | Token decimals |

### Timeline Diagram

```
        depositDeadline          depositDeadline + lockDuration
              │                              │
──────────────┼──────────────────────────────┼──────────────────▶ time
              │                              │
  DEPOSIT     │        LOCKED PERIOD         │    WITHDRAW
  ALLOWED     │        (no withdrawals)      │    ALLOWED
              │                              │
  withdraw()  │        withdraw() REVERTS    │   withdraw()
  allowed     │                              │   with YIELD
```

---

## Part 2: Base Mini-App Integration

### Architecture Overview

```
┌─────────────────────────────────────────────────┐
│                 Base Mini-App                    │
│  ┌──────────────┐    ┌─────────────────────┐   │
│  │   Next.js    │───▶│   Wagmi + Viem      │   │
│  │   Frontend   │    │   (React Hooks)     │   │
│  └──────────────┘    └─────────────────────┘   │
│                              │                  │
│                              ▼                  │
│                    ┌─────────────────────┐     │
│                    │  Base Smart Wallet  │     │
│                    │  (Auto-connected)   │     │
│                    └─────────────────────┘     │
└─────────────────────────────────────────────────┘
                           │
                           ▼
               ┌─────────────────────┐
               │   Base Network      │
               │  TokenLockYield     │
               │  USDC Contract      │
               │  Morpho Vault       │
               └─────────────────────┘
```

### Setup Steps

#### 1. Install Dependencies

```bash
npm install wagmi viem @tanstack/react-query @farcaster/miniapp-sdk @farcaster/miniapp-wagmi-connector
```

#### 2. Configure Wagmi

```typescript
// lib/wagmi.ts
import { http, createConfig } from 'wagmi'
import { base } from 'wagmi/chains'
import { farcasterMiniApp } from '@farcaster/miniapp-wagmi-connector'
import { baseAccount } from '@base/miniapp-wagmi-connector' // if using Base Account

export const config = createConfig({
  chains: [base],
  transports: {
    [base.id]: http()
  },
  connectors: [
    farcasterMiniApp(),
    // Optional: baseAccount for enhanced smart wallet features
  ]
})
```

#### 3. Wrap App with Providers

```typescript
// app/providers.tsx
'use client'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { config } from '@/lib/wagmi'

const queryClient = new QueryClient()

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </WagmiProvider>
  )
}
```

### Contract Integration

#### Contract ABI (Key Functions)

```typescript
// lib/abi.ts
export const tokenLockYieldAbi = [
  // User functions
  {
    name: 'deposit',
    type: 'function',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    name: 'withdraw',
    type: 'function',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    name: 'withdrawWithSlippage',
    type: 'function',
    inputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'minReceived', type: 'uint256' }
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  // View functions
  {
    name: 'balanceOf',
    type: 'function',
    inputs: [{ name: 'user', type: 'address' }],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'userPendingYield',
    type: 'function',
    inputs: [{ name: 'user', type: 'address' }],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'depositDeadline',
    type: 'function',
    inputs: [],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'lockDuration',
    type: 'function',
    inputs: [],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'totalSupply',
    type: 'function',
    inputs: [],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'pendingYield',
    type: 'function',
    inputs: [],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
] as const

export const erc20Abi = [
  {
    name: 'approve',
    type: 'function',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' }
    ],
    outputs: [{ type: 'bool' }],
    stateMutability: 'nonpayable',
  },
  {
    name: 'allowance',
    type: 'function',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' }
    ],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'balanceOf',
    type: 'function',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
] as const
```

#### Contract Addresses

```typescript
// lib/contracts.ts
export const CONTRACTS = {
  // Deploy these and update addresses
  TOKEN_LOCK_YIELD: '0x...', // Your deployed TokenLockYield proxy
  USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC on Base
} as const
```

### React Hooks Implementation

#### Read Contract State

```typescript
// hooks/useTokenLock.ts
import { useAccount, useReadContract, useReadContracts } from 'wagmi'
import { tokenLockYieldAbi, erc20Abi } from '@/lib/abi'
import { CONTRACTS } from '@/lib/contracts'
import { formatUnits } from 'viem'

export function useTokenLockState() {
  const { address } = useAccount()

  const { data, isLoading } = useReadContracts({
    contracts: [
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'balanceOf',
        args: [address!],
      },
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'userPendingYield',
        args: [address!],
      },
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'depositDeadline',
      },
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'lockDuration',
      },
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'totalSupply',
      },
      {
        address: CONTRACTS.TOKEN_LOCK_YIELD,
        abi: tokenLockYieldAbi,
        functionName: 'pendingYield',
      },
      {
        address: CONTRACTS.USDC,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [address!],
      },
      {
        address: CONTRACTS.USDC,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [address!, CONTRACTS.TOKEN_LOCK_YIELD],
      },
    ],
    query: { enabled: !!address },
  })

  const [
    lockedBalance,
    userYield,
    depositDeadline,
    lockDuration,
    totalSupply,
    totalYield,
    usdcBalance,
    allowance,
  ] = data || []

  return {
    isLoading,
    lockedBalance: lockedBalance?.result ? formatUnits(lockedBalance.result, 6) : '0',
    userYield: userYield?.result ? formatUnits(userYield.result, 6) : '0',
    depositDeadline: depositDeadline?.result ? Number(depositDeadline.result) : 0,
    lockDuration: lockDuration?.result ? Number(lockDuration.result) : 0,
    totalSupply: totalSupply?.result ? formatUnits(totalSupply.result, 6) : '0',
    totalYield: totalYield?.result ? formatUnits(totalYield.result, 6) : '0',
    usdcBalance: usdcBalance?.result ? formatUnits(usdcBalance.result, 6) : '0',
    allowance: allowance?.result || 0n,
  }
}
```

#### Batch Approve + Deposit (Smart Wallet)

```typescript
// hooks/useDeposit.ts
import { useSendCalls } from 'wagmi'
import { encodeFunctionData, parseUnits } from 'viem'
import { tokenLockYieldAbi, erc20Abi } from '@/lib/abi'
import { CONTRACTS } from '@/lib/contracts'

export function useDeposit() {
  const { sendCalls, isPending, isSuccess, error } = useSendCalls()

  const deposit = async (amount: string) => {
    const amountWei = parseUnits(amount, 6) // USDC has 6 decimals

    // Batch: Approve + Deposit in one transaction
    sendCalls({
      calls: [
        {
          to: CONTRACTS.USDC,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [CONTRACTS.TOKEN_LOCK_YIELD, amountWei],
          }),
        },
        {
          to: CONTRACTS.TOKEN_LOCK_YIELD,
          data: encodeFunctionData({
            abi: tokenLockYieldAbi,
            functionName: 'deposit',
            args: [amountWei],
          }),
        },
      ],
    })
  }

  return { deposit, isPending, isSuccess, error }
}
```

#### Withdraw Hook

```typescript
// hooks/useWithdraw.ts
import { useSendCalls } from 'wagmi'
import { encodeFunctionData, parseUnits } from 'viem'
import { tokenLockYieldAbi } from '@/lib/abi'
import { CONTRACTS } from '@/lib/contracts'

export function useWithdraw() {
  const { sendCalls, isPending, isSuccess, error } = useSendCalls()

  const withdraw = async (amount: string, slippageBps: number = 100) => {
    const amountWei = parseUnits(amount, 6)
    // minReceived = amount * (1 - slippage%)
    const minReceived = amountWei - (amountWei * BigInt(slippageBps)) / 10000n

    sendCalls({
      calls: [
        {
          to: CONTRACTS.TOKEN_LOCK_YIELD,
          data: encodeFunctionData({
            abi: tokenLockYieldAbi,
            functionName: 'withdrawWithSlippage',
            args: [amountWei, minReceived],
          }),
        },
      ],
    })
  }

  return { withdraw, isPending, isSuccess, error }
}
```

### UI Components

#### Deposit Component

```typescript
// components/DepositForm.tsx
'use client'
import { useState } from 'react'
import { useAccount } from 'wagmi'
import { useTokenLockState } from '@/hooks/useTokenLock'
import { useDeposit } from '@/hooks/useDeposit'

export function DepositForm() {
  const [amount, setAmount] = useState('')
  const { address, isConnected } = useAccount()
  const { usdcBalance, depositDeadline, lockedBalance } = useTokenLockState()
  const { deposit, isPending, isSuccess } = useDeposit()

  const now = Math.floor(Date.now() / 1000)
  const canDeposit = now < depositDeadline

  if (!isConnected) {
    return <p>Connect wallet to deposit</p>
  }

  return (
    <div>
      <h2>Deposit USDC</h2>

      <div>
        <p>Your USDC Balance: {usdcBalance}</p>
        <p>Your Locked Balance: {lockedBalance}</p>
        <p>Deposit Deadline: {new Date(depositDeadline * 1000).toLocaleString()}</p>
      </div>

      {canDeposit ? (
        <form onSubmit={(e) => { e.preventDefault(); deposit(amount) }}>
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Amount in USDC"
            step="0.000001"
          />
          <button type="submit" disabled={isPending}>
            {isPending ? 'Depositing...' : 'Deposit'}
          </button>
        </form>
      ) : (
        <p>Deposit period has ended</p>
      )}

      {isSuccess && <p>Deposit successful!</p>}
    </div>
  )
}
```

#### Withdraw Component

```typescript
// components/WithdrawForm.tsx
'use client'
import { useState } from 'react'
import { useAccount } from 'wagmi'
import { useTokenLockState } from '@/hooks/useTokenLock'
import { useWithdraw } from '@/hooks/useWithdraw'

export function WithdrawForm() {
  const [amount, setAmount] = useState('')
  const { isConnected } = useAccount()
  const { lockedBalance, userYield, depositDeadline, lockDuration } = useTokenLockState()
  const { withdraw, isPending, isSuccess } = useWithdraw()

  const now = Math.floor(Date.now() / 1000)
  const lockEndTime = depositDeadline + lockDuration
  const isLocked = now > depositDeadline && now < lockEndTime
  const canWithdraw = !isLocked && Number(lockedBalance) > 0

  if (!isConnected) {
    return <p>Connect wallet to withdraw</p>
  }

  return (
    <div>
      <h2>Withdraw USDC + Yield</h2>

      <div>
        <p>Locked Balance: {lockedBalance} USDC</p>
        <p>Pending Yield: {userYield} USDC</p>
        <p>Total Available: {(Number(lockedBalance) + Number(userYield)).toFixed(6)} USDC</p>
        {isLocked && (
          <p>Lock ends: {new Date(lockEndTime * 1000).toLocaleString()}</p>
        )}
      </div>

      {canWithdraw ? (
        <form onSubmit={(e) => { e.preventDefault(); withdraw(amount) }}>
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Amount to withdraw"
            max={lockedBalance}
            step="0.000001"
          />
          <button type="submit" disabled={isPending}>
            {isPending ? 'Withdrawing...' : 'Withdraw'}
          </button>
          <button
            type="button"
            onClick={() => setAmount(lockedBalance)}
          >
            Max
          </button>
        </form>
      ) : isLocked ? (
        <p>Tokens are locked until {new Date(lockEndTime * 1000).toLocaleString()}</p>
      ) : (
        <p>No tokens to withdraw</p>
      )}

      {isSuccess && <p>Withdrawal successful!</p>}
    </div>
  )
}
```

### Mini-App SDK Integration

```typescript
// app/page.tsx
'use client'
import { useEffect } from 'react'
import sdk from '@farcaster/miniapp-sdk'
import { DepositForm } from '@/components/DepositForm'
import { WithdrawForm } from '@/components/WithdrawForm'

export default function Home() {
  useEffect(() => {
    // Signal mini-app is ready
    sdk.actions.ready()
  }, [])

  return (
    <main>
      <h1>Token Lock Yield</h1>
      <p>Lock your USDC to earn yield!</p>

      <DepositForm />
      <WithdrawForm />
    </main>
  )
}
```

---

## Part 3: Key Considerations

### Smart Wallet Benefits

| Feature | Benefit |
|---------|---------|
| **Batch transactions** | Approve + Deposit in one user action |
| **Gasless** | Base Account sponsors gas fees |
| **No connection flow** | Auto-connects in Base App |
| **Passkey auth** | One-tap authentication |

### Error Handling

```typescript
// Common errors to handle
const ERROR_MESSAGES = {
  'DepositPeriodOver()': 'Deposit period has ended',
  'LockPeriodOngoing()': 'Tokens are still locked',
  'ExceedsBalance()': 'Insufficient locked balance',
  'ZeroAmount()': 'Amount must be greater than 0',
  'SlippageExceeded()': 'Price moved too much, try again',
  'BelowMinDeposit()': 'Below minimum deposit amount',
}
```

### Testing on Base Sepolia

1. Deploy contract to Base Sepolia (chainId: 84532)
2. Get test USDC from Base Sepolia faucet
3. Update contract addresses in `lib/contracts.ts`
4. Test mini-app in Base App preview

---

## Part 4: Gas Sponsorship (Paymaster Integration)

Enable gasless transactions for users via Coinbase Developer Platform (CDP) Paymaster.

### Architecture with Paymaster

```
┌─────────────────────────────────────────────────────────────┐
│                      Base Mini-App                           │
│  ┌──────────────┐    ┌─────────────────────┐                │
│  │   Frontend   │───▶│   useSendCalls +    │                │
│  │              │    │   useCapabilities   │                │
│  └──────────────┘    └─────────────────────┘                │
│                              │                               │
│                              ▼                               │
│                    ┌─────────────────────┐                  │
│                    │  Base Smart Wallet  │                  │
│                    └─────────────────────┘                  │
└─────────────────────────────────────────────────────────────┘
                           │
           ┌───────────────┼───────────────┐
           ▼               ▼               ▼
┌──────────────────┐ ┌──────────┐ ┌──────────────────┐
│ CDP Paymaster    │ │   Base   │ │ TokenLockYield   │
│ (Sponsors Gas)   │ │ Network  │ │ Contract         │
└──────────────────┘ └──────────┘ └──────────────────┘
```

### Setup Steps

#### 1. Get CDP Paymaster URL

1. Go to [Coinbase Developer Platform](https://portal.cdp.coinbase.com)
2. Navigate to **Onchain Tools > Paymaster**
3. Copy your Paymaster service URL
4. Configure contracts allowlist (specify which contract functions to sponsor)

**Important:** Base offers up to $15k in gas credits through the Base Gasless Campaign.

#### 2. Create Backend Proxy (Security Required)

Never expose your Paymaster URL in client code. Create an API route:

```typescript
// app/api/paymaster/route.ts
import { NextRequest, NextResponse } from 'next/server'

const PAYMASTER_URL = process.env.CDP_PAYMASTER_URL!

export async function POST(request: NextRequest) {
  const body = await request.json()

  const response = await fetch(PAYMASTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  const data = await response.json()
  return NextResponse.json(data)
}
```

Add to `.env.local`:
```
CDP_PAYMASTER_URL=https://api.developer.coinbase.com/rpc/v1/base/YOUR_API_KEY
```

#### 3. Check Paymaster Capabilities

```typescript
// hooks/usePaymasterCapabilities.ts
import { useAccount, useCapabilities } from 'wagmi'
import { base } from 'wagmi/chains'

export function usePaymasterCapabilities() {
  const { address } = useAccount()
  const { data: capabilities } = useCapabilities({ account: address })

  const paymasterSupported =
    capabilities?.[base.id]?.paymasterService?.supported === true

  const getCapabilities = () => {
    if (!paymasterSupported) return undefined

    return {
      paymasterService: {
        url: '/api/paymaster', // Your proxy endpoint
      },
    }
  }

  return {
    paymasterSupported,
    capabilities: getCapabilities(),
  }
}
```

#### 4. Update Deposit Hook with Sponsorship

```typescript
// hooks/useDeposit.ts (updated)
import { useSendCalls } from 'wagmi'
import { encodeFunctionData, parseUnits } from 'viem'
import { tokenLockYieldAbi, erc20Abi } from '@/lib/abi'
import { CONTRACTS } from '@/lib/contracts'
import { usePaymasterCapabilities } from './usePaymasterCapabilities'

export function useDeposit() {
  const { sendCalls, isPending, isSuccess, error } = useSendCalls()
  const { capabilities, paymasterSupported } = usePaymasterCapabilities()

  const deposit = async (amount: string) => {
    const amountWei = parseUnits(amount, 6)

    sendCalls({
      calls: [
        {
          to: CONTRACTS.USDC,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [CONTRACTS.TOKEN_LOCK_YIELD, amountWei],
          }),
        },
        {
          to: CONTRACTS.TOKEN_LOCK_YIELD,
          data: encodeFunctionData({
            abi: tokenLockYieldAbi,
            functionName: 'deposit',
            args: [amountWei],
          }),
        },
      ],
      // Include paymaster capabilities if supported
      ...(capabilities && { capabilities }),
    })
  }

  return {
    deposit,
    isPending,
    isSuccess,
    error,
    isSponsored: paymasterSupported,
  }
}
```

#### 5. Update Withdraw Hook with Sponsorship

```typescript
// hooks/useWithdraw.ts (updated)
import { useSendCalls } from 'wagmi'
import { encodeFunctionData, parseUnits } from 'viem'
import { tokenLockYieldAbi } from '@/lib/abi'
import { CONTRACTS } from '@/lib/contracts'
import { usePaymasterCapabilities } from './usePaymasterCapabilities'

export function useWithdraw() {
  const { sendCalls, isPending, isSuccess, error } = useSendCalls()
  const { capabilities, paymasterSupported } = usePaymasterCapabilities()

  const withdraw = async (amount: string, slippageBps: number = 100) => {
    const amountWei = parseUnits(amount, 6)
    const minReceived = amountWei - (amountWei * BigInt(slippageBps)) / 10000n

    sendCalls({
      calls: [
        {
          to: CONTRACTS.TOKEN_LOCK_YIELD,
          data: encodeFunctionData({
            abi: tokenLockYieldAbi,
            functionName: 'withdrawWithSlippage',
            args: [amountWei, minReceived],
          }),
        },
      ],
      ...(capabilities && { capabilities }),
    })
  }

  return {
    withdraw,
    isPending,
    isSuccess,
    error,
    isSponsored: paymasterSupported,
  }
}
```

#### 6. Show Sponsored Badge in UI

```typescript
// components/SponsoredBadge.tsx
export function SponsoredBadge({ isSponsored }: { isSponsored: boolean }) {
  if (!isSponsored) return null

  return (
    <span className="sponsored-badge">
      Gas Sponsored
    </span>
  )
}

// Usage in DepositForm.tsx
const { deposit, isPending, isSuccess, isSponsored } = useDeposit()

return (
  <form>
    {/* ... form fields ... */}
    <button type="submit" disabled={isPending}>
      {isPending ? 'Depositing...' : 'Deposit'}
      <SponsoredBadge isSponsored={isSponsored} />
    </button>
  </form>
)
```

### Fallback Behavior

If paymaster is unavailable, transactions still work - users pay gas normally:

```typescript
// The spread operator handles this automatically:
...(capabilities && { capabilities })

// If capabilities is undefined, no paymaster is used
// Transaction proceeds with user paying gas
```

### CDP Paymaster Contract Allowlist

Configure which functions get sponsored in CDP portal:

| Contract | Function | Sponsor? |
|----------|----------|----------|
| TokenLockYield | `deposit` | Yes |
| TokenLockYield | `withdraw` | Yes |
| TokenLockYield | `withdrawWithSlippage` | Yes |
| USDC | `approve` | Yes (for TokenLockYield only) |

### Testing Sponsorship

1. Deploy to Base Sepolia
2. Configure CDP Paymaster for Base Sepolia
3. Verify in wallet UI: "This transaction is sponsored"
4. Check CDP dashboard for gas credit usage

---

## Files Summary

| File | Purpose |
|------|---------|
| `lib/wagmi.ts` | Wagmi configuration with connectors |
| `lib/abi.ts` | Contract ABIs |
| `lib/contracts.ts` | Deployed contract addresses |
| `app/providers.tsx` | React providers wrapper |
| `app/api/paymaster/route.ts` | Backend proxy for paymaster URL |
| `hooks/useTokenLock.ts` | Read contract state |
| `hooks/useDeposit.ts` | Deposit transaction with sponsorship |
| `hooks/useWithdraw.ts` | Withdraw transaction with sponsorship |
| `hooks/usePaymasterCapabilities.ts` | Check paymaster support |
| `components/DepositForm.tsx` | Deposit UI |
| `components/WithdrawForm.tsx` | Withdraw UI |
| `components/SponsoredBadge.tsx` | Gas sponsored indicator |

---

## Sources

- [Base Account Documentation](https://docs.base.org/mini-apps/core-concepts/base-account)
- [Farcaster Mini Apps Wallet Guide](https://miniapps.farcaster.xyz/docs/guides/wallets)
- [useSendCalls Hook](https://wagmi.sh/react/api/hooks/useSendCalls)
- [Batch Transactions](https://docs.base.org/smart-wallet/guides/batch-transactions)
- [CDP Paymaster Guide](https://docs.cdp.coinbase.com/paymaster/guides/wagmi-viem-integration)
- [Base Paymaster Documentation](https://docs.base.org/smart-wallet/guides/paymasters)
- [useCapabilities Hook](https://wagmi.sh/react/api/hooks/useCapabilities)
