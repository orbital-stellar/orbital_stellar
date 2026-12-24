#![no_std]

//! Prepaid rent for other people's contracts.
//!
//! Every Stellar contract stops being live unless somebody keeps extending its
//! ledger entries. A tank holds XLM for one target contract. Anyone may call
//! `renew()`: it extends the target and repays the caller from the tank, in the
//! same transaction. Nobody holds a key that can spend a tank, so if every
//! keeper vanished, the money would still be there and anyone could step in.
//!
//! Ways to pay:
//!
//! - `prepay()` buys a fixed number of renewals at their worst-case price.
//! - `fund()` is a contribution of any size, from anyone.
//! - `charge()` collects the tank's toll from whoever uses the target. The
//!   target can call it, or an unmodified target can be called through the
//!   `toll-gate` contract, which does.
//! - `save()` puts money in the caller's own account here. With `set_autopay()`
//!   it covers renewals of every tank they own, and `withdraw()` takes it back.
//! - `pay()` is a payment nobody gets back, such as a sponsor paying by card.
//!
//! Prepayments and contributions hold shares, and `refund()` returns a
//! funder's share of what is unspent at any time. Tolls and payments are kept apart,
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
    /// The toll is higher than the caller agreed to pay.
    TollTooHigh = 12,
    /// The terms cannot change while funders have money in the tank.
    TermsLocked = 13,
    /// The amount is more than the savings hold.
    InsufficientSavings = 14,
}

/// Rent money for one target. The target never changes, and the terms cannot
/// change while funders have money in it, so nobody can redirect or reprice
/// what others put in.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tank {
    /// Who opened the tank. Sets the toll and autopay, never touches funds.
    pub owner: Address,
    pub target: Address,
    /// Ledgers each renewal extends the target to.
    pub period: u32,
    /// Most one renewal can repay, in stroops.
    pub max_reward: i128,
    /// Unspent stroops belonging to funders.
    pub balance: i128,
    /// Unspent stroops from tolls and payments. Spent first, never refunded.
    pub usage: i128,
    /// What `charge()` collects per use, in stroops.
    pub toll: i128,
    /// Most the owner's savings add to one renewal. Spent last; 0 is off.
    pub autopay: i128,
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
    Savings(Address),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Opened {
    #[topic]
    pub tank: u64,
    #[topic]
    pub target: Address,
    pub owner: Address,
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

/// A toll or payment. Separate from `Funded` because it buys no shares.
#[contractevent]
#[derive(Clone, Debug)]
pub struct Paid {
    #[topic]
    pub tank: u64,
    #[topic]
    pub payer: Address,
    pub amount: i128,
}

/// Carries everything a receipt needs: what was bought, for how long, what it
/// cost and whose money paid for it.
#[contractevent]
#[derive(Clone, Debug)]
pub struct Renewed {
    #[topic]
    pub tank: u64,
    #[topic]
    pub target: Address,
    pub keeper: Address,
    pub reward: i128,
    pub from_usage: i128,
    pub from_funders: i128,
    pub from_savings: i128,
    pub renewed_at: u32,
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
pub struct Saved {
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Withdrawn {
    #[topic]
    pub owner: Address,
    pub amount: i128,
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
    // Only the caller's own records. This contract's code costs far more than
    // any single call, so it is kept live by a tank of its own, not by users.
    env.storage().persistent().extend_ttl(key, ttl / 2, ttl);
}

fn save(env: &Env, id: u64, tank: &Tank) {
    let key = DataKey::Tank(id);
    env.storage().persistent().set(&key, tank);
    let until_due = tank.due_at.saturating_sub(env.ledger().sequence());
    keep(env, &key, tank.period.max(until_due));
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

fn load_savings(env: &Env, owner: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Savings(owner.clone()))
        .unwrap_or(0)
}

fn save_savings(env: &Env, owner: &Address, amount: i128) {
    let key = DataKey::Savings(owner.clone());
    env.storage().persistent().set(&key, &amount);
    keep(env, &key, 0);
}

/// What the owner's savings may add to one renewal right now.
fn autopay_available(env: &Env, tank: &Tank) -> i128 {
    if tank.autopay == 0 {
        return 0;
    }
    load_savings(env, &tank.owner).min(tank.autopay)
}

fn check_terms(env: &Env, period: u32, max_reward: i128) -> Result<(), Error> {
    if period < MIN_PERIOD || period > env.storage().max_ttl() {
        return Err(Error::InvalidPeriod);
    }
    if max_reward < REWARD_FLOOR_DIVISOR {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

/// Whether anyone's refundable money is in the tank. Shares of a spent tank
/// are worth nothing, so they decide nothing.
fn has_funders(tank: &Tank) -> bool {
    tank.total_shares > 0 && tank.balance >= DUST
}

/// Takes money that buys no shares.
fn add_usage(env: &Env, id: u64, tank: &mut Tank, from: &Address, amount: i128) {
    tank.usage += amount;
    // No `save()`: extending storage would surprise one unlucky user with the
    // tank's own rent.
    env.storage().persistent().set(&DataKey::Tank(id), &*tank);
    token_client(env).transfer(from, env.current_contract_address(), &amount);
    Paid {
        tank: id,
        payer: from.clone(),
        amount,
    }
    .publish(env);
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

    /// Open a tank for `target` and return its id. The owner need not have
    /// anything to do with the target.
    ///
    /// `period` is how many ledgers each renewal lasts, up to the network's
    /// maximum. A target can have several tanks, so opening one with bad terms
    /// does not stop anybody from opening another.
    ///
    /// `live_until` is the ledger the target expires at now, which sets when
    /// the first renewal falls due. A contract cannot check it: too early and
    /// the first renewal buys little time for its price, too late and the
    /// target expires first. 0 makes the first renewal due at once.
    pub fn open(
        env: Env,
        owner: Address,
        target: Address,
        period: u32,
        max_reward: i128,
        live_until: u32,
    ) -> Result<u64, Error> {
        owner.require_auth();
        check_terms(&env, period, max_reward)?;
        let now = env.ledger().sequence();
        if live_until > now.saturating_add(env.storage().max_ttl()) {
            return Err(Error::InvalidPeriod);
        }
        let code = code_of(&target)?;

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        let tank = Tank {
            owner: owner.clone(),
            target: target.clone(),
            period,
            max_reward,
            balance: 0,
            usage: 0,
            toll: 0,
            autopay: 0,
            total_shares: 0,
            round: 0,
            code: code.clone(),
            due_at: live_until.saturating_sub(lead(period)).max(now),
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
            owner,
            period,
            max_reward,
            code,
        }
        .publish(&env);
        Ok(id)
    }

    /// Change how long each renewal lasts and the most it can cost.
    ///
    /// Only while no funder has money in the tank: they paid under the old
    /// terms.
    pub fn set_terms(env: Env, tank: u64, period: u32, max_reward: i128) -> Result<(), Error> {
        let mut t = load(&env, tank)?;
        t.owner.require_auth();
        check_terms(&env, period, max_reward)?;
        if has_funders(&t) {
            return Err(Error::TermsLocked);
        }
        t.period = period;
        t.max_reward = max_reward;
        save(&env, tank, &t);
        Ok(())
    }

    /// Set what `charge()` collects per use. 0 makes the target free to use.
    pub fn set_toll(env: Env, tank: u64, toll: i128) -> Result<(), Error> {
        let mut t = load(&env, tank)?;
        t.owner.require_auth();
        if toll < 0 {
            return Err(Error::InvalidAmount);
        }
        t.toll = toll;
        save(&env, tank, &t);
        Ok(())
    }

    /// Let the owner's savings add up to `limit` to each renewal of this tank,
    /// once its own money runs out. 0 switches it off.
    pub fn set_autopay(env: Env, tank: u64, limit: i128) -> Result<(), Error> {
        let mut t = load(&env, tank)?;
        t.owner.require_auth();
        if limit < 0 {
            return Err(Error::InvalidAmount);
        }
        t.autopay = limit;
        save(&env, tank, &t);
        Ok(())
    }

    /// Put money aside in the caller's own account. One account can keep any
    /// number of contracts live.
    pub fn save(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let total = load_savings(&env, &owner) + amount;
        save_savings(&env, &owner, total);
        token_client(&env).transfer(&owner, env.current_contract_address(), &amount);
        Saved { owner, amount }.publish(&env);
        Ok(total)
    }

    /// Take savings back. Only ever pays the account they belong to.
    pub fn withdraw(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let left = load_savings(&env, &owner) - amount;
        if left < 0 {
            return Err(Error::InsufficientSavings);
        }
        save_savings(&env, &owner, left);
        token_client(&env).transfer(&env.current_contract_address(), &owner, &amount);
        Withdrawn { owner, amount }.publish(&env);
        Ok(left)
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

    /// Collect the tank's toll from someone using the target, and return the
    /// target. Buys no shares: it is a price for a service, not a deposit.
    ///
    /// `max_toll` is the most `from` agreed to, in case the owner raises the
    /// toll first. Works while the tank is paused, so an unapproved upgrade
    /// never stops people from using the target.
    pub fn charge(env: Env, from: Address, tank: u64, max_toll: i128) -> Result<Address, Error> {
        from.require_auth();
        let mut t = load(&env, tank)?;
        if t.toll > max_toll {
            return Err(Error::TollTooHigh);
        }
        if t.toll > 0 {
            let toll = t.toll;
            add_usage(&env, tank, &mut t, &from, toll);
        }
        Ok(t.target)
    }

    /// Pay any amount towards renewals, without a claim to get it back.
    pub fn pay(env: Env, from: Address, tank: u64, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut t = load(&env, tank)?;
        add_usage(&env, tank, &mut t, &from, amount);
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
        let savings = autopay_available(&env, &t);
        let reward = asking_price(&t, now).min(t.usage + t.balance + savings);
        if reward < min_reward {
            return Err(Error::RewardTooLow);
        }

        env.deployer()
            .extend_ttl(t.target.clone(), t.period, t.period);
        let from_usage = reward.min(t.usage);
        let from_funders = (reward - from_usage).min(t.balance);
        let from_savings = reward - from_usage - from_funders;
        t.usage -= from_usage;
        t.balance -= from_funders;
        if from_savings > 0 {
            let left = load_savings(&env, &t.owner) - from_savings;
            save_savings(&env, &t.owner, left);
        }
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
            from_usage,
            from_funders,
            from_savings,
            renewed_at: now,
            live_until: now + t.period,
        }
        .publish(&env);
        Ok(reward)
    }

    /// Vote to keep paying now that the target runs different code.
    ///
    /// The funder names the hash they reviewed, so an upgrade that lands
    /// between their review and this call is rejected rather than approved.
    /// While no funder has money in the tank, the owner decides alone.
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
        if !has_funders(&t) && from == t.owner {
            t.code = code.clone();
            save(&env, tank, &t);
            CodeApproved {
                tank,
                target: t.target,
                code,
            }
            .publish(&env);
            return Ok(());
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
            reward: asking_price(&t, env.ledger().sequence())
                .min(t.usage + t.balance + autopay_available(&env, &t)),
            paused: code_of(&t.target)? != t.code,
        })
    }

    /// Stroops `owner` has saved.
    pub fn savings(env: Env, owner: Address) -> i128 {
        load_savings(&env, &owner)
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
