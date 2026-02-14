// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity ^0.8.6;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/security/PausableUpgradeable.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "./interfaces/IERC4626.sol";

contract TokenLockYield is
    OwnableUpgradeable,
    ReentrancyGuardUpgradeable,
    PausableUpgradeable,
    IERC20
{
    using SafeERC20 for IERC20;

    ERC20 public token;
    uint256 public depositDeadline;
    uint256 public lockDuration;

    string public name;
    string public symbol;
    uint256 public override totalSupply;
    mapping(address => uint256) public override balanceOf;

    IERC4626 public morphoVault;
    uint256 public totalShares;
    bool public yieldEnabled;
    uint256 public minDepositAmount;

    error ExceedsBalance();
    error DepositPeriodOver();
    error LockPeriodOngoing();
    error TransferFailed();
    error NotSupported();
    error VaultNotSet();
    error InsufficientLiquidity();
    error SlippageExceeded();
    error BelowMinDeposit();
    error ZeroAmount();
    error AssetMismatch();
    error YieldStillEnabled();
    error ExceedsVaultCap();

    event MorphoVaultSet(address indexed vault);
    event YieldEnabled(bool enabled);
    event MinDepositAmountSet(uint256 amount);
    event YieldClaimed(address indexed user, uint256 yield);
    event EmergencyWithdraw(uint256 shares, uint256 assets);

    function initialize(
        address _owner,
        address _token,
        uint256 _depositDeadline,
        uint256 _lockDuration,
        string memory _name,
        string memory _symbol
    ) public initializer {
        __Ownable_init();
        __ReentrancyGuard_init();
        __Pausable_init();
        transferOwnership(_owner);
        token = ERC20(_token);
        depositDeadline = _depositDeadline;
        lockDuration = _lockDuration;
        name = _name;
        symbol = _symbol;
        totalSupply = 0;
        totalShares = 0;
        yieldEnabled = false;
        minDepositAmount = 0;
    }

    function deposit(uint256 amount) public nonReentrant whenNotPaused {
        if (block.timestamp > depositDeadline) {
            revert DepositPeriodOver();
        }
        if (amount == 0) {
            revert ZeroAmount();
        }
        if (minDepositAmount > 0 && amount < minDepositAmount) {
            revert BelowMinDeposit();
        }

        IERC20(address(token)).safeTransferFrom(msg.sender, address(this), amount);

        if (yieldEnabled && address(morphoVault) != address(0)) {
            uint256 maxDeposit = morphoVault.maxDeposit(address(this));
            if (amount > maxDeposit) {
                revert ExceedsVaultCap();
            }
            IERC20(address(token)).safeApprove(address(morphoVault), 0);
            IERC20(address(token)).safeApprove(address(morphoVault), amount);
            uint256 shares = morphoVault.deposit(amount, address(this));
            totalShares += shares;
        }

        balanceOf[msg.sender] += amount;
        totalSupply += amount;

        emit Transfer(msg.sender, address(this), amount);
    }

    function withdraw(uint256 amount) public nonReentrant whenNotPaused {
        if (
            block.timestamp > depositDeadline &&
            block.timestamp < depositDeadline + lockDuration
        ) {
            revert LockPeriodOngoing();
        }
        if (balanceOf[msg.sender] < amount) {
            revert ExceedsBalance();
        }
        if (amount == 0) {
            revert ZeroAmount();
        }

        if (yieldEnabled && totalShares > 0 && address(morphoVault) != address(0)) {
            uint256 sharesToBurn = _calculateSharesToBurn(amount);

            balanceOf[msg.sender] -= amount;
            totalSupply -= amount;

            uint256 assetsReceived = morphoVault.redeem(sharesToBurn, address(this), address(this));
            totalShares -= sharesToBurn;

            uint256 yield = assetsReceived > amount ? assetsReceived - amount : 0;
            if (yield > 0) {
                emit YieldClaimed(msg.sender, yield);
            }

            IERC20(address(token)).safeTransfer(msg.sender, assetsReceived);
        } else {
            balanceOf[msg.sender] -= amount;
            totalSupply -= amount;
            IERC20(address(token)).safeTransfer(msg.sender, amount);
        }

        emit Transfer(address(this), msg.sender, amount);
    }

    function withdrawWithSlippage(
        uint256 amount,
        uint256 minReceived
    ) public nonReentrant whenNotPaused {
        if (
            block.timestamp > depositDeadline &&
            block.timestamp < depositDeadline + lockDuration
        ) {
            revert LockPeriodOngoing();
        }
        if (balanceOf[msg.sender] < amount) {
            revert ExceedsBalance();
        }
        if (amount == 0) {
            revert ZeroAmount();
        }

        if (yieldEnabled && totalShares > 0 && address(morphoVault) != address(0)) {
            uint256 sharesToBurn = _calculateSharesToBurn(amount);

            uint256 expectedAssets = morphoVault.previewRedeem(sharesToBurn);
            if (expectedAssets < minReceived) {
                revert SlippageExceeded();
            }

            balanceOf[msg.sender] -= amount;
            totalSupply -= amount;

            uint256 assetsReceived = morphoVault.redeem(sharesToBurn, address(this), address(this));
            if (assetsReceived < minReceived) {
                revert SlippageExceeded();
            }
            totalShares -= sharesToBurn;

            uint256 yield = assetsReceived > amount ? assetsReceived - amount : 0;
            if (yield > 0) {
                emit YieldClaimed(msg.sender, yield);
            }

            IERC20(address(token)).safeTransfer(msg.sender, assetsReceived);
        } else {
            if (amount < minReceived) {
                revert SlippageExceeded();
            }
            balanceOf[msg.sender] -= amount;
            totalSupply -= amount;
            IERC20(address(token)).safeTransfer(msg.sender, amount);
        }

        emit Transfer(address(this), msg.sender, amount);
    }

    function _calculateSharesToBurn(uint256 amount) internal view returns (uint256) {
        if (totalSupply == 0) return 0;
        return (amount * totalShares) / totalSupply;
    }

    function setMorphoVault(address _vault) external onlyOwner {
        if (yieldEnabled) {
            revert YieldStillEnabled();
        }
        if (_vault != address(0) && IERC4626(_vault).asset() != address(token)) {
            revert AssetMismatch();
        }
        morphoVault = IERC4626(_vault);
        emit MorphoVaultSet(_vault);
    }

    function enableYield(bool _enabled) external onlyOwner {
        if (_enabled && address(morphoVault) == address(0)) {
            revert VaultNotSet();
        }
        yieldEnabled = _enabled;
        emit YieldEnabled(_enabled);
    }

    function setMinDepositAmount(uint256 _amount) external onlyOwner {
        minDepositAmount = _amount;
        emit MinDepositAmountSet(_amount);
    }

    function emergencyWithdrawFromVault() external onlyOwner {
        if (totalShares == 0 || address(morphoVault) == address(0)) {
            return;
        }

        uint256 sharesToRedeem = totalShares;
        uint256 assetsReceived = morphoVault.redeem(sharesToRedeem, address(this), address(this));
        totalShares = 0;
        yieldEnabled = false;

        emit EmergencyWithdraw(sharesToRedeem, assetsReceived);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function totalAssetsInVault() external view returns (uint256) {
        if (totalShares == 0 || address(morphoVault) == address(0)) {
            return 0;
        }
        return morphoVault.convertToAssets(totalShares);
    }

    function pendingYield() external view returns (uint256) {
        if (totalShares == 0 || address(morphoVault) == address(0)) {
            return 0;
        }
        uint256 totalAssets = morphoVault.convertToAssets(totalShares);
        return totalAssets > totalSupply ? totalAssets - totalSupply : 0;
    }

    function userPendingYield(address user) external view returns (uint256) {
        if (totalShares == 0 || address(morphoVault) == address(0) || balanceOf[user] == 0) {
            return 0;
        }
        uint256 totalAssets = morphoVault.convertToAssets(totalShares);
        if (totalAssets <= totalSupply) {
            return 0;
        }
        uint256 totalYield = totalAssets - totalSupply;
        return (totalYield * balanceOf[user]) / totalSupply;
    }

    function decimals() public view returns (uint8) {
        return token.decimals();
    }

    function transfer(address, uint256) external pure override returns (bool) {
        revert NotSupported();
    }

    function allowance(address, address) external pure override returns (uint256) {
        revert NotSupported();
    }

    function approve(address, uint256) external pure override returns (bool) {
        revert NotSupported();
    }

    function transferFrom(address, address, uint256) external pure override returns (bool) {
        revert NotSupported();
    }
}
