#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PolicyError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Paused = 3,
    InvalidAmount = 4,
    RecipientNotAllowed = 5,
    MaxPerRequestExceeded = 6,
    DailyLimitExceeded = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyConfig {
    pub owner: Address,
    pub max_per_request: i128,
    pub daily_limit: i128,
    pub period_ledgers: u32,
    pub paused: bool,
    pub allowed_recipients: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WindowUsage {
    pub window_start_ledger: u32,
    pub spent: i128,
}

#[contracttype]
pub enum DataKey {
    Config,
    Usage,
}

#[contract]
pub struct BudgetPolicyContract;

#[contractimpl]
impl BudgetPolicyContract {
    pub fn init(
        env: Env,
        owner: Address,
        max_per_request: i128,
        daily_limit: i128,
        period_ledgers: u32,
        allowed_recipients: Vec<Address>,
    ) -> Result<(), PolicyError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(PolicyError::AlreadyInitialized);
        }
        owner.require_auth();
        if max_per_request <= 0 || daily_limit <= 0 || max_per_request > daily_limit {
            return Err(PolicyError::InvalidAmount);
        }

        let cfg = PolicyConfig {
            owner,
            max_per_request,
            daily_limit,
            period_ledgers,
            paused: false,
            allowed_recipients,
        };
        let usage = WindowUsage {
            window_start_ledger: env.ledger().sequence(),
            spent: 0,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::Usage, &usage);
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), PolicyError> {
        let mut cfg: PolicyConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(PolicyError::NotInitialized)?;
        cfg.owner.require_auth();
        cfg.paused = paused;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(())
    }

    pub fn authorize_spend(
        env: Env,
        recipient: Address,
        amount: i128,
    ) -> Result<i128, PolicyError> {
        let cfg: PolicyConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(PolicyError::NotInitialized)?;
        if cfg.paused {
            return Err(PolicyError::Paused);
        }
        if amount <= 0 {
            return Err(PolicyError::InvalidAmount);
        }
        if !cfg.allowed_recipients.contains(&recipient) {
            return Err(PolicyError::RecipientNotAllowed);
        }
        if amount > cfg.max_per_request {
            return Err(PolicyError::MaxPerRequestExceeded);
        }

        let current_ledger = env.ledger().sequence();
        let mut usage: WindowUsage = env
            .storage()
            .instance()
            .get(&DataKey::Usage)
            .unwrap_or(WindowUsage {
                window_start_ledger: current_ledger,
                spent: 0,
            });

        if current_ledger.saturating_sub(usage.window_start_ledger) >= cfg.period_ledgers {
            usage.window_start_ledger = current_ledger;
            usage.spent = 0;
        }

        if usage.spent + amount > cfg.daily_limit {
            return Err(PolicyError::DailyLimitExceeded);
        }

        usage.spent += amount;
        env.storage().instance().set(&DataKey::Usage, &usage);
        Ok(cfg.daily_limit - usage.spent)
    }

    pub fn get_config(env: Env) -> Result<PolicyConfig, PolicyError> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(PolicyError::NotInitialized)
    }
}
