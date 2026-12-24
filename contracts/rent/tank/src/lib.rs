#![no_std]

//! Prepaid rent for other people's contracts.
//!
//! Every Stellar contract stops being live unless somebody keeps extending its
//! ledger entries. A tank holds XLM for one target contract. Anyone may call
//! `renew()`: it extends the target and repays the caller from the tank, in the
//! same transaction. Nobody holds a key that can spend a tank, so if every
//! keeper vanished, the money would still be there and anyone could step in.
//!
//! Three ways to fill a tank:
//!
//! - `prepay()` buys a fixed number of renewals at their worst-case price.
//! - `fund()` is a contribution of any size, from anyone.
//! - `pay()` is a small charge a contract adds to its own calls, so its users
//!   keep it alive.
//!
//! Prepayments and contributions hold shares, and `refund()` returns a
//! funder's share of what is unspent at any time. Usage charges are kept apart,
//! are spent first, and can only ever pay for renewals: if they joined the
//! shared balance, a late funder could contribute a little and withdraw them.
//!
//! **A tank pins the code it was funded for.** If the target starts running
//! different code, renewals stop until funders holding more than half the
//! shares approve it. The hash comes from the host, which resolves CAP-85
//! shared references, so an upgrade made by the reference's owner is caught
//! even though the target's own entry never changed.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Executable,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const STROOPS_PER_XLM: i128 = 10_000_000;

/// Shortest renewal period a tank can be opened with.
pub const MIN_PERIOD: u32 = DAY_IN_LEDGERS;
/// Smallest `fund()`. Keeps share counts large enough that rounding is worth
/// less than the network fee.
pub const MIN_FUNDING: i128 = STROOPS_PER_XLM;
/// Below this a tank counts as spent. The next contribution starts a new round
/// of shares, so an almost empty tank cannot inflate share numbers forever.
pub const DUST: i128 = STROOPS_PER_XLM / 100;
/// A renewal's repayment starts at this fraction of `max_reward`.
const REWARD_FLOOR_DIVISOR: i128 = 5;
/// Tank and funder entries outlive the target's next renewal by this much.
const STORAGE_MARGIN: u32 = 30 * DAY_IN_LEDGERS;
/// How long each use keeps this contract itself live.
const INSTANCE_TTL: u32 = 60 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No tank has this id.
    NoTank = 1,
    /// The period is under `MIN_PERIOD` or over the network's maximum TTL.
    InvalidPeriod = 2,
    /// An amount that is zero, negative or, for `fund()`, under `MIN_FUNDING`.
    InvalidAmount = 3,
    /// The target does not exist or runs built-in code, so there is no code
    /// hash to pin.
    UnsupportedTarget = 4,
    /// The target is not close enough to expiry. **Rejected, not failed**:
    /// retry at `status().due_at`.
    NotDue = 5,
    /// The target runs code the funders have not approved.
    CodeChanged = 6,
    /// The repayment is below what the caller asked for. Wait for it to rise.
    RewardTooLow = 7,
    /// The target still runs the approved code.
    NothingToApprove = 8,
    /// The target runs neither the approved code nor the code being approved.
    HashMismatch = 9,
    /// This address holds no shares in the tank.
    NotAFunder = 10,
    /// This funder already approved this code.
    AlreadyApproved = 11,
}

/// Rent money for one target. The target and terms never change after
/// `open()`, so nobody can redirect or reprice what others put in.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tank {
    pub target: Address,
    /// Ledgers each renewal extends the target to.
    pub period: u32,
    /// Most one renewal can repay, in stroops.
    pub max_reward: i128,
    /// Unspent stroops belonging to funders.
    pub balance: i128,
    /// Unspent stroops from per-use charges. Spent first, never refunded.
    pub usage: i128,
    pub total_shares: i128,
    /// Which generation of shares is current; older ones were spent.
    pub round: u32,
    /// The only code this tank pays to keep alive.
    pub code: BytesN<32>,
    /// Ledger from which the next renewal is allowed.
    pub due_at: u32,
    pub renewals: u32,
    pub ballot: Ballot,
}

/// Votes for new code. `id` changes with every new candidate, so a vote cast
/// for one candidate can never be counted towards another.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ballot {
    pub id: u32,
    pub code: Option<BytesN<32>>,
    pub shares: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Funder {
    pub shares: i128,
    pub round: u32,
    /// Last ballot this funder voted in.
    pub voted: Option<u32>,
}

/// What a keeper or a page needs to know about a tank right now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Status {
    pub due_at: u32,
    /// What `renew()` would repay if called in this ledger, in stroops.
    pub reward: i128,
    /// True while the target runs code the funders have not approved.
    pub paused: bool,
}

#[contracttype]
enum DataKey {
    Token,
    NextId,
    Tank(u64),
    Funder(u64, Address),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Opened {
    #[topic]
    pub tank: u64,
    #[topic]
    pub target: Address,
    pub period: u32,
    pub max_reward: i128,
    pub code: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Funded {
    #[topic]
    pub tank: u64,
    #[topic]
    pub funder: Address,
    pub amount: i128,
}

/// A per-use charge. Separate from `Funded` because it buys no shares.
#[contractevent]
#[derive(Clone, Debug)]
pub struct UsagePaid {
    #[topic]
    pub tank: u64,
    #[topic]
    pub payer: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Renewed {
    #[topic]
    pub tank: u64,
    #[topic]
    pub target: Address,
    pub keeper: Address,
    pub reward: i128,
    /// The target is live until at least this ledger.
    pub live_until: u32,
}

/// The funders agreed to keep paying for new code.
#[contractevent]
#[derive(Clone, Debug)]
pub struct CodeApproved {
    #[topic]
    pub tank: u64,
    #[topic]
    pub target: Address,
    pub code: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Refunded {
    #[topic]
    pub tank: u64,
    #[topic]
    pub funder: Address,
    pub amount: i128,
}

fn code_of(target: &Address) -> Result<BytesN<32>, Error> {
    match target.executable() {
        Some(Executable::Wasm(hash)) => Ok(hash),
        _ => Err(Error::UnsupportedTarget),
    }
}

/// How long before the target could expire a renewal becomes possible.
fn lead(period: u32) -> u32 {
    (period / 4).min(7 * DAY_IN_LEDGERS)
}

/// The repayment for the next renewal, ignoring the balance.
///
/// A contract cannot see what a renewal really cost the caller, so this is an
/// auction: it starts low when the target becomes due and climbs to
/// `max_reward` halfway through the lead time. The first keeper to find it
/// worthwhile sets the price.
fn asking_price(tank: &Tank, now: u32) -> i128 {
    let floor = tank.max_reward / REWARD_FLOOR_DIVISOR;
    let climb = i128::from(lead(tank.period) / 2);
    let elapsed = i128::from(now.saturating_sub(tank.due_at)).min(climb);
    floor + (tank.max_reward - floor) * elapsed / climb
}

/// Adopts the candidate code once more than half the shares approve it.
fn count_votes(env: &Env, id: u64, tank: &mut Tank) {
    let Some(code) = tank.ballot.code.clone() else {
        return;
    };
    if tank.ballot.shares * 2 <= tank.total_shares {
        return;
    }
    tank.code = code.clone();
    tank.ballot = Ballot {
        id: tank.ballot.id + 1,
        code: None,
        shares: 0,
    };
    CodeApproved {
        tank: id,
        target: tank.target.clone(),
        code,
    }
    .publish(env);
}

fn load(env: &Env, id: u64) -> Result<Tank, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Tank(id))
        .ok_or(Error::NoTank)
}

fn keep(env: &Env, key: &DataKey, period: u32) {
    let ttl = period
        .saturating_add(STORAGE_MARGIN)
        .min(env.storage().max_ttl());
    env.storage().persistent().extend_ttl(key, ttl / 2, ttl);
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL / 2, INSTANCE_TTL);
}

fn save(env: &Env, id: u64, tank: &Tank) {
    let key = DataKey::Tank(id);
    env.storage().persistent().set(&key, tank);
    keep(env, &key, tank.period);
}

/// The funder's current shares. Shares from a spent round are worth nothing.
fn load_funder(env: &Env, id: u64, tank: &Tank, funder: &Address) -> Funder {
    env.storage()
        .persistent()
        .get(&DataKey::Funder(id, funder.clone()))
        .filter(|f: &Funder| f.round == tank.round)
        .unwrap_or(Funder {
            shares: 0,
            round: tank.round,
            voted: None,
        })
}

fn token_client(env: &Env) -> token::TokenClient<'_> {
    let address: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::TokenClient::new(env, &address)
}

fn add_funds(env: &Env, id: u64, from: &Address, amount: i128) -> Result<(), Error> {
    let mut tank = load(env, id)?;
    let running = code_of(&tank.target)?;

    if tank.total_shares == 0 || tank.balance < DUST {
        // Nobody with money at stake is left to vote, so the first funder of a
        // new round accepts whatever the target runs now.
        tank.round += 1;
        tank.total_shares = 0;
        tank.code = running;
        tank.ballot = Ballot {
            id: tank.ballot.id + 1,
            code: None,
            shares: 0,
        };
    } else if tank.code != running {
        // Otherwise whoever upgraded the target could buy the vote afterwards.
        return Err(Error::CodeChanged);
    }

    let shares = if tank.total_shares == 0 {
        amount
    } else {
        amount * tank.total_shares / tank.balance
    };
    let mut funder = load_funder(env, id, &tank, from);
    funder.shares += shares;
    tank.total_shares += shares;
    tank.balance += amount;

    let key = DataKey::Funder(id, from.clone());
    env.storage().persistent().set(&key, &funder);
    keep(env, &key, tank.period);
    save(env, id, &tank);

    token_client(env).transfer(from, env.current_contract_address(), &amount);
    Funded {
        tank: id,
        funder: from.clone(),
        amount,
    }
    .publish(env);
    Ok(())
}

#[contract]
pub struct RentTank;

#[contractimpl]
impl RentTank {
    /// `token` is the native XLM contract: rent and network fees are XLM, so a
    /// tank in anything else would leave keepers with an exchange rate to bet on.
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextId, &0u64);
    }

    /// Open a tank for `target` and return its id. **Callable by anyone.**
    ///
    /// The terms are fixed for good. A target can have several tanks, so
    /// opening one with bad terms does not stop anybody from opening another.
    pub fn open(env: Env, target: Address, period: u32, max_reward: i128) -> Result<u64, Error> {
        if period < MIN_PERIOD || period > env.storage().max_ttl() {
            return Err(Error::InvalidPeriod);
        }
        if max_reward < REWARD_FLOOR_DIVISOR {
            return Err(Error::InvalidAmount);
        }
        let code = code_of(&target)?;

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        let tank = Tank {
            target: target.clone(),
            period,
            max_reward,
            balance: 0,
            usage: 0,
            total_shares: 0,
            round: 0,
            code: code.clone(),
            // A contract cannot read another entry's TTL, so assume it is due.
            due_at: env.ledger().sequence(),
            renewals: 0,
            ballot: Ballot {
                id: 0,
                code: None,
                shares: 0,
            },
        };
        save(&env, id, &tank);
        Opened {
            tank: id,
            target,
            period,
            max_reward,
            code,
        }
        .publish(&env);
        Ok(id)
    }

    /// Contribute any amount from `MIN_FUNDING` up. Refundable until spent.
    pub fn fund(env: Env, from: Address, tank: u64, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount < MIN_FUNDING {
            return Err(Error::InvalidAmount);
        }
        add_funds(&env, tank, &from, amount)
    }

    /// Pay a fixed fee that covers `renewals` renewals at their worst-case
    /// price, and return the fee. Keepers usually settle for less, and the
    /// difference stays refundable.
    pub fn prepay(env: Env, from: Address, tank: u64, renewals: u32) -> Result<i128, Error> {
        from.require_auth();
        let fee = load(&env, tank)?.max_reward * i128::from(renewals);
        if fee < MIN_FUNDING {
            return Err(Error::InvalidAmount);
        }
        add_funds(&env, tank, &from, fee)?;
        Ok(fee)
    }

    /// Add a per-use charge. Meant to be called by the target, with its user as
    /// `from`. Buys no shares: it is a price for a service, not a deposit.
    ///
    /// Accepted while the tank is paused, so an unapproved upgrade never stops
    /// the target's own users from using it.
    pub fn pay(env: Env, from: Address, tank: u64, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut t = load(&env, tank)?;
        t.usage += amount;
        // No `save()`: extending storage would surprise one unlucky user with
        // the tank's own rent.
        env.storage().persistent().set(&DataKey::Tank(tank), &t);
        token_client(&env).transfer(&from, env.current_contract_address(), &amount);
        UsagePaid {
            tank,
            payer: from,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Extend the target and repay `keeper`. **Callable by anyone.**
    ///
    /// `min_reward` protects the keeper from being paid less than expected
    /// because someone else renewed first or the tank ran low. Pass 0 to renew
    /// as a gift: that works on an empty tank too.
    pub fn renew(env: Env, tank: u64, keeper: Address, min_reward: i128) -> Result<i128, Error> {
        let mut t = load(&env, tank)?;
        let now = env.ledger().sequence();
        if now < t.due_at {
            return Err(Error::NotDue);
        }
        if code_of(&t.target)? != t.code {
            return Err(Error::CodeChanged);
        }
        let reward = asking_price(&t, now).min(t.usage + t.balance);
        if reward < min_reward {
            return Err(Error::RewardTooLow);
        }

        env.deployer()
            .extend_ttl(t.target.clone(), t.period, t.period);
        let from_usage = reward.min(t.usage);
        t.usage -= from_usage;
        t.balance -= reward - from_usage;
        t.due_at = now + t.period - lead(t.period);
        t.renewals += 1;
        save(&env, tank, &t);

        if reward > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &keeper, &reward);
        }
        Renewed {
            tank,
            target: t.target,
            keeper,
            reward,
            live_until: now + t.period,
        }
        .publish(&env);
        Ok(reward)
    }

    /// Vote to keep paying now that the target runs different code.
    ///
    /// The funder names the hash they reviewed, so an upgrade that lands
    /// between their review and this call is rejected rather than approved.
    pub fn approve(env: Env, from: Address, tank: u64, code: BytesN<32>) -> Result<(), Error> {
        from.require_auth();
        let mut t = load(&env, tank)?;
        let running = code_of(&t.target)?;
        if running == t.code {
            return Err(Error::NothingToApprove);
        }
        if running != code {
            return Err(Error::HashMismatch);
        }
        let mut funder = load_funder(&env, tank, &t, &from);
        if funder.shares == 0 {
            return Err(Error::NotAFunder);
        }
        if t.ballot.code != Some(code.clone()) {
            t.ballot = Ballot {
                id: t.ballot.id + 1,
                code: Some(code),
                shares: 0,
            };
        }
        if funder.voted == Some(t.ballot.id) {
            return Err(Error::AlreadyApproved);
        }

        funder.voted = Some(t.ballot.id);
        t.ballot.shares += funder.shares;
        let key = DataKey::Funder(tank, from);
        env.storage().persistent().set(&key, &funder);
        keep(&env, &key, t.period);
        count_votes(&env, tank, &mut t);
        save(&env, tank, &t);
        Ok(())
    }

    /// Return the caller's whole share of the unspent balance.
    ///
    /// Always available, including while paused: a funder who does not like
    /// the new code can leave instead of voting.
    pub fn refund(env: Env, from: Address, tank: u64) -> Result<i128, Error> {
        from.require_auth();
        let mut t = load(&env, tank)?;
        let funder = load_funder(&env, tank, &t, &from);
        if funder.shares == 0 {
            return Err(Error::NotAFunder);
        }

        let amount = funder.shares * t.balance / t.total_shares;
        t.balance -= amount;
        t.total_shares -= funder.shares;
        if t.ballot.code.is_some() && funder.voted == Some(t.ballot.id) {
            t.ballot.shares -= funder.shares;
        }
        // Someone leaving can turn the remaining votes into a majority.
        count_votes(&env, tank, &mut t);
        env.storage()
            .persistent()
            .remove(&DataKey::Funder(tank, from.clone()));
        save(&env, tank, &t);

        if amount > 0 {
            token_client(&env).transfer(&env.current_contract_address(), &from, &amount);
        }
        Refunded {
            tank,
            funder: from,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn tank(env: Env, tank: u64) -> Result<Tank, Error> {
        load(&env, tank)
    }

    /// Number of tanks ever opened. Ids run from 0 to one less than this.
    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextId).unwrap()
    }

    pub fn status(env: Env, tank: u64) -> Result<Status, Error> {
        let t = load(&env, tank)?;
        Ok(Status {
            due_at: t.due_at,
            reward: asking_price(&t, env.ledger().sequence()).min(t.usage + t.balance),
            paused: code_of(&t.target)? != t.code,
        })
    }

    /// Stroops `refund()` would return to `funder` right now.
    pub fn refundable(env: Env, tank: u64, funder: Address) -> Result<i128, Error> {
        let t = load(&env, tank)?;
        let shares = load_funder(&env, tank, &t, &funder).shares;
        Ok(if shares == 0 {
            0
        } else {
            shares * t.balance / t.total_shares
        })
    }
}

mod test;
