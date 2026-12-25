#![no_std]

//! Extends a contract's rent and leaves public proof that Orbital did it.
//!
//! Anyone can extend any Stellar contract with the network's own operation, but
//! that leaves no trace of who arranged it, and the network refuses memos on
//! such transactions. Going through this contract does the same extension and
//! publishes an `Extended` event in the same transaction.
//!
//! The payer pays the rent to the network as part of the transaction's fee, so
//! no money ever passes through here. There is no owner, no way to change the
//! code, and the target is never called.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, symbol_short, Address, Env, Symbol,
};

const COUNT: Symbol = symbol_short!("count");

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// `extend_to` is zero or more than the network's maximum.
    InvalidPeriod = 1,
}

/// Proof that this contract extended `target`.
#[contractevent]
#[derive(Clone, Debug)]
pub struct Extended {
    #[topic]
    pub target: Address,
    #[topic]
    pub payer: Address,
    pub extended_at: u32,
    /// The target is live until at least this ledger.
    pub live_until: u32,
}

#[contract]
pub struct RentExtender;

#[contractimpl]
impl RentExtender {
    pub fn __constructor(env: Env) {
        // Set now so that no payer is charged for the entry growing.
        env.storage().instance().set(&COUNT, &0u64);
    }

    /// Keep `target` live for at least `extend_to` ledgers from now, and return
    /// the ledger that reaches.
    ///
    /// Covers its instance, its code and the shared code reference if it has
    /// one, but not its own data entries. A contract cannot read how long
    /// another has left, so extending one that already lives longer succeeds,
    /// changes nothing and is still counted.
    pub fn extend(env: Env, payer: Address, target: Address, extend_to: u32) -> Result<u32, Error> {
        // So that nobody can be named as the payer without agreeing to it.
        payer.require_auth();
        if extend_to == 0 || extend_to > env.storage().max_ttl() {
            return Err(Error::InvalidPeriod);
        }
        env.deployer()
            .extend_ttl(target.clone(), extend_to, extend_to);

        let count = Self::count(env.clone()) + 1;
        env.storage().instance().set(&COUNT, &count);

        let extended_at = env.ledger().sequence();
        let live_until = extended_at + extend_to;
        Extended {
            target,
            payer,
            extended_at,
            live_until,
        }
        .publish(&env);
        Ok(live_until)
    }

    /// How many times `extend()` has succeeded.
    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&COUNT).unwrap_or(0)
    }
}

mod test;
